import {
  normalizeSignSpeakConfidence,
  SIGN_SPEAK_DEFAULT_BASE_URL,
  SIGN_SPEAK_STREAM_WS_URL,
  SIGN_SPEAK_WEBRTC_WS_URL,
  signSpeakLegacyBatchAcceptedResponseSchema,
  signSpeakLegacyProduceSignRequestSchema,
  signSpeakLegacyProduceSpeechRequestSchema,
  signSpeakLegacyRecognizeBlockingResponseSchema,
  signSpeakLegacyRecognizeSignRequestSchema,
  signSpeakLegacyRecognizeSpeechRequestSchema,
  signSpeakV1TranslationRequestSchema,
  signSpeakV1TranslationResponseSchema,
  type AslAutomatedCapabilities,
  type AslNormalizedError,
  type AslTenantProviderConfig,
  type GenerateAslAvatarInput,
  type RecognizeAslInput,
} from "rapid-cortex-shared";
import { env } from "../../lib/env.js";
import { makeId } from "../../lib/ids.js";
import { resolvePlainOrSecretArn } from "../../lib/runtimeSecrets.js";
import type {
  AutomatedAslTranslationProvider,
  AutomatedAvatarResult,
  AutomatedRecognitionResult,
  AutomatedSpeechRecognitionResult,
  AutomatedSpeechSynthesisResult,
  AutomatedStreamMediationResult,
} from "./interfaces.js";

export class SignSpeakVendorError extends Error {
  constructor(public readonly normalized: AslNormalizedError) {
    super(normalized.message);
    this.name = "SignSpeakVendorError";
  }
}

export interface SignSpeakHttpTransport {
  fetch(url: string, init: RequestInit): Promise<Response>;
}

const defaultTransport: SignSpeakHttpTransport = {
  fetch: (url, init) => fetch(url, init),
};

function isNonProdRuntime(): boolean {
  return env.deploymentStage !== "prod" && (env.aslMock || process.env.NODE_ENV === "test");
}

function shouldUseMock(config: AslTenantProviderConfig): boolean {
  if (env.aslMock) return true;
  if (process.env.SIGN_SPEAK_MOCK === "true") return true;
  if (isNonProdRuntime() && !config.signSpeakV1SecretArn && !config.signSpeakLegacySecretArn) {
    return true;
  }
  return false;
}

export class SignSpeakProvider implements AutomatedAslTranslationProvider {
  readonly providerId = "sign_speak" as const;
  readonly displayName = "Sign-Speak Automated ASL";
  readonly capabilities: AslAutomatedCapabilities = {
    sl2t: true,
    t2sl: true,
    videoToText: true,
    videoToSpeech: true,
    textToAvatar: true,
    speechToAvatar: true,
    streamingWebSocket: true,
    webrtc: true,
    asyncBatch: true,
    confidenceAndTimestamps: true,
  };

  constructor(private readonly transport: SignSpeakHttpTransport = defaultTransport) {}

  private resolveBaseUrl(config: AslTenantProviderConfig): string {
    return (config.signSpeakEndpointOverride || env.signSpeakBaseUrl || SIGN_SPEAK_DEFAULT_BASE_URL).replace(
      /\/$/,
      "",
    );
  }

  private async resolveV1BearerKey(config: AslTenantProviderConfig): Promise<string> {
    const arn = config.signSpeakV1SecretArn || env.signSpeakV1SecretArn;
    if (!arn) return "";
    return resolvePlainOrSecretArn(undefined, arn, { preferredField: "bearerToken" });
  }

  private async resolveLegacyApiKey(config: AslTenantProviderConfig): Promise<string> {
    const arn = config.signSpeakLegacySecretArn || env.signSpeakLegacySecretArn;
    if (!arn) return "";
    return resolvePlainOrSecretArn(undefined, arn, { preferredField: "xApiKey" });
  }

  async isConfigured(config: AslTenantProviderConfig) {
    if (env.aslMock || process.env.SIGN_SPEAK_MOCK === "true") {
      return {
        configured: true,
        credentialsSource: "mock" as const,
        notes: [
          "Mock mode enabled (ASL_MOCK=true) — synthetic Sign-Speak responses ONLY; not valid for production interpretation.",
        ],
      };
    }
    const v1Arn = config.signSpeakV1SecretArn || env.signSpeakV1SecretArn;
    const legacyArn = config.signSpeakLegacySecretArn || env.signSpeakLegacySecretArn;
    if (!v1Arn && !legacyArn) {
      return {
        configured: false,
        credentialsSource: "unconfigured" as const,
        notes: [
          "Sign-Speak API credential Secrets Manager ARNs are not configured.",
          "v1 REST (/v1/sign/translations) requires a separate Bearer credential ARN from legacy X-api-key (/recognize-sign, /produce-sign).",
        ],
        blocker: "Missing Sign-Speak Secrets Manager credential ARN.",
      };
    }
    return {
      configured: true,
      credentialsSource: "secrets_manager" as const,
      notes: [
        `Active generation: ${config.signSpeakApiGeneration}`,
        `Entitlement verified: ${config.signSpeakEntitlementVerified ? "yes" : "pending"}`,
      ],
    };
  }

  private async callWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), env.aslVendorTimeoutMs);
    try {
      return await this.transport.fetch(url, { ...init, signal: controller.signal });
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        throw new SignSpeakVendorError({
          code: "VENDOR_TIMEOUT",
          message: `Sign-Speak request timed out after ${env.aslVendorTimeoutMs}ms`,
          statusCode: 504,
          provider: "sign_speak",
          retryable: true,
        });
      }
      throw new SignSpeakVendorError({
        code: "VENDOR_UNAVAILABLE",
        message: "Unable to reach Sign-Speak API",
        statusCode: 503,
        provider: "sign_speak",
        retryable: true,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  private normalizeHttpFailure(status: number, bodyText: string): SignSpeakVendorError {
    if (status === 402 || status === 429 || /OUT_OF_QUOTA|quota/i.test(bodyText)) {
      return new SignSpeakVendorError({
        code: "VENDOR_QUOTA_EXHAUSTED",
        message: "Sign-Speak API quota exhausted or rate-limited.",
        statusCode: 429,
        provider: "sign_speak",
        retryable: status === 429,
      });
    }
    if (status === 401 || status === 403) {
      return new SignSpeakVendorError({
        code: "VENDOR_UNAVAILABLE",
        message: "Sign-Speak credential authentication rejected for configured API generation.",
        statusCode: 502,
        provider: "sign_speak",
        retryable: false,
      });
    }
    if (status >= 500) {
      return new SignSpeakVendorError({
        code: "VENDOR_UNAVAILABLE",
        message: `Sign-Speak upstream service error (${status}).`,
        statusCode: 503,
        provider: "sign_speak",
        retryable: true,
      });
    }
    return new SignSpeakVendorError({
      code: "VALIDATION_ERROR",
      message: `Sign-Speak rejected request (${status}).`,
      statusCode: 400,
      provider: "sign_speak",
      retryable: false,
    });
  }

  async recognizeSign(params: {
    agencyId: string;
    sessionId: string;
    config: AslTenantProviderConfig;
    input: RecognizeAslInput;
  }): Promise<AutomatedRecognitionResult> {
    const start = Date.now();
    if (params.input.batchId) {
      return this.pollRecognitionBatch({
        agencyId: params.agencyId,
        sessionId: params.sessionId,
        config: params.config,
        batchId: params.input.batchId,
      });
    }

    if (shouldUseMock(params.config) && !(params.config.signSpeakV1SecretArn || params.config.signSpeakLegacySecretArn)) {
      return {
        providerId: "sign_speak",
        apiGeneration: "mock",
        status: "completed",
        feedbackId: makeId("ssfb"),
        modelVersion: params.input.modelVersion ?? (params.config.signSpeakApiGeneration === "v1_bearer" ? "slr-4-md" : "SLR.4.1"),
        englishText:
          "[MOCK SIGN-SPEAK SL2T] Need medical assistance at front entrance; person has difficulty breathing.",
        confidence: 0.91,
        timestampStartSec: 0,
        timestampEndSec: Math.max(2, params.input.durationSeconds ?? 4),
        latencyMs: Math.max(1, Date.now() - start),
        isMock: true,
      };
    }

    const baseUrl = this.resolveBaseUrl(params.config);

    if (params.config.signSpeakApiGeneration === "v1_bearer" && params.input.videoUrl) {
      const token = await this.resolveV1BearerKey(params.config);
      if (!token) {
        throw new SignSpeakVendorError({
          code: "VENDOR_NOT_CONFIGURED",
          message: "Sign-Speak v1 Bearer credential ARN is not configured.",
          statusCode: 503,
          provider: "sign_speak",
          retryable: false,
        });
      }
      const reqPayload = signSpeakV1TranslationRequestSchema.parse({
        model: params.input.modelVersion || "slr-4-md",
        input: { url: params.input.videoUrl },
        sign_language: params.input.signLanguage,
        language: params.input.language,
      });
      const res = await this.callWithTimeout(`${baseUrl}/v1/sign/translations`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(reqPayload),
      });
      const text = await res.text();
      if (!res.ok) throw this.normalizeHttpFailure(res.status, text);
      const parsed = signSpeakV1TranslationResponseSchema.parse(JSON.parse(text));
      const firstSeg = parsed.segments?.[0];
      const englishText =
        parsed.translation ||
        parsed.text ||
        parsed.segments?.map((s) => s.text || s.prediction || "").filter(Boolean).join(" ") ||
        "";
      const norm = normalizeSignSpeakConfidence(firstSeg?.confidence ?? parsed.confidence);
      const isPending = parsed.status === "pending" || parsed.status === "processing";
      return {
        providerId: "sign_speak",
        apiGeneration: "v1_bearer",
        status: isPending ? "batch_pending" : "completed",
        batchId: isPending ? parsed.translation_id || parsed.id : undefined,
        modelVersion: reqPayload.model,
        englishText,
        confidence: norm.linear,
        rawLogConfidence: norm.rawLog,
        timestampStartSec: firstSeg?.timestamp_start_sec ?? firstSeg?.start,
        timestampEndSec: firstSeg?.timestamp_end_sec ?? firstSeg?.end,
        latencyMs: Date.now() - start,
        isMock: false,
      };
    }

    // Legacy / React-SDK REST (`X-api-key`)
    const apiKey = await this.resolveLegacyApiKey(params.config);
    if (!apiKey) {
      throw new SignSpeakVendorError({
        code: "VENDOR_NOT_CONFIGURED",
        message: "Sign-Speak X-api-key credential ARN is not configured for legacy /recognize-sign.",
        statusCode: 503,
        provider: "sign_speak",
        retryable: false,
      });
    }
    if (!params.input.videoBase64) {
      throw new SignSpeakVendorError({
        code: "VALIDATION_ERROR",
        message: "Sign-Speak /recognize-sign requires base64 video payload.",
        statusCode: 400,
        provider: "sign_speak",
        retryable: false,
      });
    }
    const body = signSpeakLegacyRecognizeSignRequestSchema.parse({
      payload: params.input.videoBase64,
      single_recognition_mode: params.input.singleRecognitionMode,
      request_class: params.input.requestClass,
      model_version: params.input.modelVersion || "SLR.4.1",
      hint: params.input.hint,
    });
    const res = await this.callWithTimeout(`${baseUrl}/recognize-sign`, {
      method: "POST",
      headers: {
        "X-api-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    const raw = await res.text();
    if (!res.ok) throw this.normalizeHttpFailure(res.status, raw);
    const json = JSON.parse(raw) as unknown;

    if (res.status === 202) {
      const batch = signSpeakLegacyBatchAcceptedResponseSchema.parse(json);
      return {
        providerId: "sign_speak",
        apiGeneration: "legacy_x_api_key",
        status: "batch_pending",
        batchId: batch.batch_id,
        modelVersion: body.model_version,
        englishText: "",
        latencyMs: Date.now() - start,
        isMock: false,
      };
    }

    const blocking = signSpeakLegacyRecognizeBlockingResponseSchema.parse(json);
    const first = blocking.prediction[0];
    const norm = normalizeSignSpeakConfidence(first?.confidence);
    return {
      providerId: "sign_speak",
      apiGeneration: "legacy_x_api_key",
      status: "completed",
      feedbackId: blocking.feedback_id ?? first?.feedback_id,
      modelVersion: body.model_version,
      englishText: blocking.prediction.map((p) => p.prediction).join(" ").trim(),
      confidence: norm.linear,
      rawLogConfidence: norm.rawLog,
      timestampStartSec: first?.timestamp_start_sec,
      timestampEndSec: blocking.prediction[blocking.prediction.length - 1]?.timestamp_end_sec,
      latencyMs: Date.now() - start,
      isMock: false,
    };
  }

  async pollRecognitionBatch(params: {
    agencyId: string;
    sessionId: string;
    config: AslTenantProviderConfig;
    batchId: string;
  }): Promise<AutomatedRecognitionResult> {
    const start = Date.now();
    if (shouldUseMock(params.config) && !(params.config.signSpeakLegacySecretArn)) {
      return {
        providerId: "sign_speak",
        apiGeneration: "mock",
        status: "completed",
        batchId: params.batchId,
        englishText: "[MOCK SIGN-SPEAK BATCH] Sign recognition batch completed.",
        confidence: 0.89,
        latencyMs: Date.now() - start,
        isMock: true,
      };
    }

    const apiKey = await this.resolveLegacyApiKey(params.config);
    if (!apiKey) {
      throw new SignSpeakVendorError({
        code: "VENDOR_NOT_CONFIGURED",
        message: "Sign-Speak X-api-key credential ARN is required to poll /recognize-sign/{batch_id}.",
        statusCode: 503,
        provider: "sign_speak",
        retryable: false,
      });
    }
    const baseUrl = this.resolveBaseUrl(params.config);
    const res = await this.callWithTimeout(
      `${baseUrl}/recognize-sign/${encodeURIComponent(params.batchId)}`,
      {
        method: "GET",
        headers: { "X-api-key": apiKey },
      },
    );
    const raw = await res.text();
    if (!res.ok) throw this.normalizeHttpFailure(res.status, raw);
    const parsed = signSpeakLegacyRecognizeBlockingResponseSchema.parse(JSON.parse(raw));
    const first = parsed.prediction[0];
    const norm = normalizeSignSpeakConfidence(first?.confidence);
    return {
      providerId: "sign_speak",
      apiGeneration: "legacy_x_api_key",
      status: "completed",
      batchId: params.batchId,
      feedbackId: parsed.feedback_id,
      englishText: parsed.prediction.map((p) => p.prediction).join(" ").trim(),
      confidence: norm.linear,
      rawLogConfidence: norm.rawLog,
      timestampStartSec: first?.timestamp_start_sec,
      timestampEndSec: parsed.prediction[parsed.prediction.length - 1]?.timestamp_end_sec,
      latencyMs: Date.now() - start,
      isMock: false,
    };
  }

  async produceSignAvatar(params: {
    agencyId: string;
    sessionId: string;
    config: AslTenantProviderConfig;
    input: GenerateAslAvatarInput;
  }): Promise<AutomatedAvatarResult> {
    const start = Date.now();
    if (params.input.batchId) {
      return this.pollAvatarBatch({
        agencyId: params.agencyId,
        sessionId: params.sessionId,
        config: params.config,
        batchId: params.input.batchId,
      });
    }

    if (shouldUseMock(params.config) && !params.config.signSpeakLegacySecretArn) {
      const mockSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270"><rect width="100%" height="100%" fill="#0f172a"/><text x="24" y="48" fill="#38bdf8" font-size="16" font-family="sans-serif">MOCK SIGN-SPEAK ASL AVATAR (${params.input.identity})</text><text x="24" y="96" fill="#e2e8f0" font-size="14" font-family="sans-serif">${(params.input.text ?? "").slice(0, 56)}</text></svg>`;
      return {
        providerId: "sign_speak",
        apiGeneration: "mock",
        status: "completed",
        modelVersion: params.input.modelVersion ?? "SLP.3.0",
        contentType: "image/svg+xml",
        videoUrl: `data:image/svg+xml;base64,${Buffer.from(mockSvg).toString("base64")}`,
        latencyMs: Math.max(1, Date.now() - start),
        isMock: true,
      };
    }

    const apiKey = await this.resolveLegacyApiKey(params.config);
    if (!apiKey) {
      throw new SignSpeakVendorError({
        code: "VENDOR_NOT_CONFIGURED",
        message: "Sign-Speak X-api-key credential ARN is required for /produce-sign.",
        statusCode: 503,
        provider: "sign_speak",
        retryable: false,
      });
    }

    const body = signSpeakLegacyProduceSignRequestSchema.parse({
      english: params.input.text,
      timestamped_english: params.input.timestampedEnglish,
      request_class: params.input.requestClass,
      identity: params.input.identity,
      model_version: params.input.modelVersion ?? "SLP.3.0",
      resolution: params.input.resolution,
    });
    const baseUrl = this.resolveBaseUrl(params.config);
    const res = await this.callWithTimeout(`${baseUrl}/produce-sign`, {
      method: "POST",
      headers: {
        "X-api-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

    if (res.status === 202) {
      const json = signSpeakLegacyBatchAcceptedResponseSchema.parse(await res.json());
      return {
        providerId: "sign_speak",
        apiGeneration: "legacy_x_api_key",
        status: "batch_pending",
        batchId: json.batch_id,
        modelVersion: body.model_version,
        latencyMs: Date.now() - start,
        isMock: false,
      };
    }

    if (!res.ok) {
      throw this.normalizeHttpFailure(res.status, await res.text());
    }

    const bytes = Buffer.from(await res.arrayBuffer());
    const contentType = res.headers.get("content-type") ?? "video/mp4";
    return {
      providerId: "sign_speak",
      apiGeneration: "legacy_x_api_key",
      status: "completed",
      modelVersion: body.model_version,
      contentType,
      videoBase64Preview: bytes.toString("base64"),
      latencyMs: Date.now() - start,
      isMock: false,
    };
  }

  async pollAvatarBatch(params: {
    agencyId: string;
    sessionId: string;
    config: AslTenantProviderConfig;
    batchId: string;
  }): Promise<AutomatedAvatarResult> {
    const start = Date.now();
    if (shouldUseMock(params.config) && !params.config.signSpeakLegacySecretArn) {
      return {
        providerId: "sign_speak",
        apiGeneration: "mock",
        status: "completed",
        batchId: params.batchId,
        contentType: "video/mp4",
        latencyMs: Date.now() - start,
        isMock: true,
      };
    }
    const apiKey = await this.resolveLegacyApiKey(params.config);
    if (!apiKey) {
      throw new SignSpeakVendorError({
        code: "VENDOR_NOT_CONFIGURED",
        message: "Sign-Speak X-api-key credential ARN is required for GET /produce-sign/{id}.",
        statusCode: 503,
        provider: "sign_speak",
        retryable: false,
      });
    }
    const baseUrl = this.resolveBaseUrl(params.config);
    const res = await this.callWithTimeout(
      `${baseUrl}/produce-sign/${encodeURIComponent(params.batchId)}`,
      {
        method: "GET",
        headers: { "X-api-key": apiKey },
      },
    );
    if (res.status === 202) {
      return {
        providerId: "sign_speak",
        apiGeneration: "legacy_x_api_key",
        status: "batch_pending",
        batchId: params.batchId,
        latencyMs: Date.now() - start,
        isMock: false,
      };
    }
    if (!res.ok) throw this.normalizeHttpFailure(res.status, await res.text());
    const bytes = Buffer.from(await res.arrayBuffer());
    return {
      providerId: "sign_speak",
      apiGeneration: "legacy_x_api_key",
      status: "completed",
      batchId: params.batchId,
      contentType: res.headers.get("content-type") ?? "video/mp4",
      videoBase64Preview: bytes.toString("base64"),
      latencyMs: Date.now() - start,
      isMock: false,
    };
  }

  async deleteAvatarArtifact(params: {
    config: AslTenantProviderConfig;
    artifactId: string;
  }): Promise<void> {
    if (shouldUseMock(params.config) && !params.config.signSpeakLegacySecretArn) return;
    const apiKey = await this.resolveLegacyApiKey(params.config);
    if (!apiKey) return;
    const baseUrl = this.resolveBaseUrl(params.config);
    await this.callWithTimeout(
      `${baseUrl}/produce-sign/${encodeURIComponent(params.artifactId)}`,
      {
        method: "DELETE",
        headers: { "X-api-key": apiKey },
      },
    );
  }

  async recognizeSpeech(params: {
    config: AslTenantProviderConfig;
    audioBase64: string;
    hint?: string;
  }): Promise<AutomatedSpeechRecognitionResult> {
    const start = Date.now();
    if (shouldUseMock(params.config) && !params.config.signSpeakLegacySecretArn) {
      return {
        englishText: "[MOCK SIGN-SPEAK STT] Help is being dispatched to your location.",
        confidence: 0.94,
        latencyMs: Date.now() - start,
        isMock: true,
      };
    }
    const apiKey = await this.resolveLegacyApiKey(params.config);
    if (!apiKey) {
      throw new SignSpeakVendorError({
        code: "VENDOR_NOT_CONFIGURED",
        message: "Sign-Speak X-api-key credential ARN required for /recognize-speech.",
        statusCode: 503,
        provider: "sign_speak",
        retryable: false,
      });
    }
    const body = signSpeakLegacyRecognizeSpeechRequestSchema.parse({
      payload: params.audioBase64,
      single_recognition_mode: true,
      request_class: "BLOCKING",
      model: "MAIN",
      hint: params.hint,
    });
    const baseUrl = this.resolveBaseUrl(params.config);
    const res = await this.callWithTimeout(`${baseUrl}/recognize-speech`, {
      method: "POST",
      headers: {
        "X-api-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    const raw = await res.text();
    if (!res.ok) throw this.normalizeHttpFailure(res.status, raw);
    const parsed = signSpeakLegacyRecognizeBlockingResponseSchema.parse(JSON.parse(raw));
    const norm = normalizeSignSpeakConfidence(parsed.prediction[0]?.confidence);
    return {
      englishText: parsed.prediction.map((p) => p.prediction).join(" ").trim(),
      confidence: norm.linear,
      latencyMs: Date.now() - start,
      isMock: false,
    };
  }

  async produceSpeech(params: {
    config: AslTenantProviderConfig;
    text: string;
    identity: "MALE" | "FEMALE";
  }): Promise<AutomatedSpeechSynthesisResult> {
    const start = Date.now();
    if (shouldUseMock(params.config) && !params.config.signSpeakLegacySecretArn) {
      return {
        contentType: "audio/mpeg",
        durationMs: Math.max(800, params.text.length * 55),
        latencyMs: Date.now() - start,
        isMock: true,
      };
    }
    const apiKey = await this.resolveLegacyApiKey(params.config);
    if (!apiKey) {
      throw new SignSpeakVendorError({
        code: "VENDOR_NOT_CONFIGURED",
        message: "Sign-Speak X-api-key credential ARN required for /produce-speech.",
        statusCode: 503,
        provider: "sign_speak",
        retryable: false,
      });
    }
    const body = signSpeakLegacyProduceSpeechRequestSchema.parse({
      english: params.text,
      request_class: "BLOCKING",
      model: params.identity,
    });
    const baseUrl = this.resolveBaseUrl(params.config);
    const res = await this.callWithTimeout(`${baseUrl}/produce-speech`, {
      method: "POST",
      headers: {
        "X-api-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw this.normalizeHttpFailure(res.status, await res.text());
    return {
      contentType: res.headers.get("content-type") ?? "audio/mpeg",
      durationMs: Math.max(800, params.text.length * 55),
      latencyMs: Date.now() - start,
      isMock: false,
    };
  }

  async prepareStreamingSession(params: {
    agencyId: string;
    sessionId: string;
    config: AslTenantProviderConfig;
    transport: "websocket" | "webrtc";
  }): Promise<AutomatedStreamMediationResult> {
    const isMock = shouldUseMock(params.config);
    // Security rule: NEVER emit persistent Sign-Speak keys to browser/mobile bundles.
    // Gateway mediates streaming via internal session handle and server-side Secrets Manager lookup.
    return {
      transport: params.transport,
      gatewayMediated: true,
      sessionHandle: makeId("aslstream"),
      vendorEndpointHint:
        params.transport === "webrtc" ? SIGN_SPEAK_WEBRTC_WS_URL : SIGN_SPEAK_STREAM_WS_URL,
      signalingNote:
        params.transport === "webrtc"
          ? "WebRTC SDP/ICE and DataChannel ('chat') mediated through NexCort ASL Gateway; no Sign-Speak secret exposed to client."
          : "Streaming sign frames mediated through NexCort ASL Gateway; Sign-Speak credentials remain inside Secrets Manager.",
      iceServers: [{ urls: ["stun:stun.l.google.com:19302"] }],
      isMock,
    };
  }
}
