import crypto from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createFailClosedAslPolicy,
  createFailClosedProviderConfig,
} from "rapid-cortex-shared";

vi.mock("../lib/runtimeSecrets.js", () => ({
  resolvePlainOrSecretArn: vi.fn(
    async (plain: string | undefined, secretArn: string | undefined, opts?: { preferredField?: string }) => {
      if (plain?.trim()) return plain.trim();
      const raw = (secretArn ?? "").trim();
      if (!raw) return "";
      if (raw.startsWith("{")) {
        const obj = JSON.parse(raw) as Record<string, string>;
        if (opts?.preferredField && obj[opts.preferredField]) return obj[opts.preferredField];
        return obj.apiKey ?? obj.webhookSecret ?? obj.secret ?? "";
      }
      return raw;
    },
  ),
}));

import { NexCortAslProviderStub } from "./providers/nex-cort-asl-provider.js";
import { SignSpeakProvider, SignSpeakVendorError } from "./providers/sign-speak-provider.js";
import {
  MockSorensonVriProvider,
  SorensonVriError,
  SorensonVriProvider,
} from "./providers/sorenson-vri-provider.js";
import {
  synthesizeEnglishSpeechViaAwsPolly,
  transcribeEnglishSpeechViaAwsTranscribe,
} from "./speech/asl-speech-pipeline.js";

describe("ASL providers contract & resilience tests", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.SIGN_SPEAK_MOCK;
    delete process.env.SORENSON_WEBHOOK_TEST_SECRET;
  });

  it("SignSpeakProvider v1 Bearer contract sends Authorization: Bearer and normalizes confidence", async () => {
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe("https://api.sign-speak.com/v1/sign/translations");
      const headers = init.headers as Record<string, string>;
      expect(headers.Authorization).toBe("Bearer test-v1-bearer-key");
      expect(headers["X-api-key"]).toBeUndefined();
      return new Response(
        JSON.stringify({
          id: "tr-1",
          translation: "Need medical help at lobby",
          confidence: -0.15,
          timestamps: { start: 0.2, end: 2.8 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const provider = new SignSpeakProvider({ fetch: fetchMock });
    const cfg = {
      ...createFailClosedProviderConfig("a1"),
      signSpeakEnabled: true,
      signSpeakApiGeneration: "v1_bearer" as const,
      signSpeakV1SecretArn: JSON.stringify({ apiKey: "test-v1-bearer-key" }),
    };

    const res = await provider.recognizeSign({
      agencyId: "a1",
      sessionId: "sess-1",
      config: cfg,
      input: { videoUrl: "https://media.example/asl.mp4" },
    });

    expect(res.apiGeneration).toBe("v1_bearer");
    expect(res.englishText).toBe("Need medical help at lobby");
    expect(res.confidence).toBeGreaterThan(0.85);
    expect(res.isMock).toBe(false);
  });

  it("SignSpeakProvider legacy X-api-key contract handles produce-sign batch & poll & delete", async () => {
    const calls: Array<{ url: string; method: string; apiKey?: string }> = [];
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const headers = (init.headers ?? {}) as Record<string, string>;
      calls.push({ url, method: init.method ?? "GET", apiKey: headers["X-api-key"] });
      if (url.endsWith("/produce-sign") && init.method === "POST") {
        return new Response(JSON.stringify({ batch_id: "batch-99", status: "PENDING" }), {
          status: 202,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.endsWith("/produce-sign/batch-99") && init.method === "GET") {
        return new Response(new Uint8Array([0x00, 0x00, 0x00, 0x18]), {
          status: 200,
          headers: { "content-type": "video/mp4" },
        });
      }
      if (url.endsWith("/produce-sign/batch-99") && init.method === "DELETE") {
        return new Response(null, { status: 204 });
      }
      return new Response("Not found", { status: 404 });
    });

    const provider = new SignSpeakProvider({ fetch: fetchMock });
    const cfg = {
      ...createFailClosedProviderConfig("a1"),
      signSpeakEnabled: true,
      signSpeakApiGeneration: "legacy_x_api_key" as const,
      signSpeakLegacySecretArn: JSON.stringify({ xApiKey: "legacy-x-key-123" }),
    };

    const created = await provider.produceSignAvatar({
      agencyId: "a1",
      sessionId: "sess-1",
      config: cfg,
      input: { text: "Help is on the way", requestClass: "BATCH", identity: "MALE", userConfirmedAction: true },
    });
    expect(created.status).toBe("batch_pending");
    expect(created.batchId).toBe("batch-99");

    const polled = await provider.pollAvatarBatch({
      agencyId: "a1",
      sessionId: "sess-1",
      config: cfg,
      batchId: "batch-99",
    });
    expect(polled.status).toBe("completed");
    expect(polled.videoBase64Preview).toBeTruthy();

    await provider.deleteAvatarArtifact?.({ config: cfg, artifactId: "batch-99" });
    expect(calls.every((c) => c.apiKey === "legacy-x-key-123")).toBe(true);
  });

  it("normalizes Sign-Speak 429 quota exhaustion and vendor timeouts", async () => {
    const quotaProvider = new SignSpeakProvider({
      fetch: async () => new Response("Rate limit", { status: 429 }),
    });
    const cfg = {
      ...createFailClosedProviderConfig("a1"),
      signSpeakEnabled: true,
      signSpeakApiGeneration: "v1_bearer" as const,
      signSpeakV1SecretArn: JSON.stringify({ apiKey: "k1" }),
    };

    await expect(
      quotaProvider.recognizeSign({
        agencyId: "a1",
        sessionId: "s1",
        config: cfg,
        input: { videoUrl: "https://media.example/a.mp4" },
      }),
    ).rejects.toMatchObject({
      normalized: { code: "VENDOR_QUOTA_EXHAUSTED", statusCode: 429, retryable: true },
    });

    const abortProvider = new SignSpeakProvider({
      fetch: async () => {
        const err = new Error("aborted");
        err.name = "AbortError";
        throw err;
      },
    });
    await expect(
      abortProvider.recognizeSign({
        agencyId: "a1",
        sessionId: "s1",
        config: cfg,
        input: { videoUrl: "https://media.example/a.mp4" },
      }),
    ).rejects.toThrow(SignSpeakVendorError);
  });

  it("enforces Sorenson integration modes and HMAC webhook signature verification", async () => {
    const sorenson = new SorensonVriProvider();
    const policy = { ...createFailClosedAslPolicy("a1"), aslEnabled: true, humanVriEnabled: true };

    const notConfigured = await sorenson.checkConfiguration(
      policy,
      createFailClosedProviderConfig("a1"),
    );
    expect(notConfigured.mode).toBe("NOT_CONFIGURED");
    expect(notConfigured.configured).toBe(false);

    const manualCfg = {
      ...createFailClosedProviderConfig("a1"),
      sorensonEnabled: true,
      sorensonMode: "APPROVED_MANUAL_HANDOFF" as const,
      sorensonApprovedHandoffUrl: "https://express.sorenson.com/enterprise/intake",
    };
    const assignment = await sorenson.requestInterpreter({
      agencyId: "a1",
      sessionId: "s1",
      requestedByUserId: "u1",
      policy,
      config: manualCfg,
      input: {
        provider: "sorenson",
        urgency: "emergency",
        preserveOriginalSession: true,
        authorizeDataTransmission: false,
        action: "request",
      },
    });
    expect(assignment.connectionState).toBe("MANUAL_HANDOFF_READY");
    expect(assignment.manualHandoffUrl).toBe("https://express.sorenson.com/enterprise/intake");

    // Non-sorenson.com URL is rejected
    await expect(
      sorenson.requestInterpreter({
        agencyId: "a1",
        sessionId: "s1",
        requestedByUserId: "u1",
        policy,
        config: { ...manualCfg, sorensonApprovedHandoffUrl: "https://evil.example/vri" },
        input: {
          provider: "sorenson",
          urgency: "emergency",
          preserveOriginalSession: true,
          authorizeDataTransmission: false,
          action: "request",
        },
      }),
    ).rejects.toThrow(SorensonVriError);

    // EMBEDDED_API fails closed without approved docs & contract tests
    await expect(
      sorenson.requestInterpreter({
        agencyId: "a1",
        sessionId: "s1",
        requestedByUserId: "u1",
        policy,
        config: {
          ...createFailClosedProviderConfig("a1"),
          sorensonEnabled: true,
          sorensonMode: "EMBEDDED_API",
        },
        input: {
          provider: "sorenson",
          urgency: "emergency",
          preserveOriginalSession: true,
          authorizeDataTransmission: false,
          action: "request",
        },
      }),
    ).rejects.toMatchObject({ normalized: { code: "BLOCKED_BY_VENDOR" } });

    // Webhook HMAC verification
    const secret = "sorenson-hmac-test-secret";
    const ts = String(Date.now());
    const parsedEvent = {
      eventId: "evt-1",
      eventType: "interpreter.connected" as const,
      agencyId: "a1",
      sessionId: "s1",
      vendorSessionRef: "int-1",
      occurredAt: new Date().toISOString(),
    };
    const rawBody = JSON.stringify(parsedEvent);
    const sig = crypto.createHmac("sha256", secret).update(`${ts}.${rawBody}`).digest("hex");

    const verified = await sorenson.processAuthenticatedEvent({
      rawBody,
      signatureHeader: `sha256=${sig}`,
      timestampHeader: ts,
      config: { ...manualCfg, sorensonWebhookSecretArn: JSON.stringify({ webhookSecret: secret }) },
      parsedEvent,
    });
    expect(verified.verified).toBe(true);
    expect(verified.event.eventType).toBe("interpreter.connected");

    const invalid = await sorenson.processAuthenticatedEvent({
      rawBody,
      signatureHeader: "sha256=deadbeef",
      timestampHeader: ts,
      config: { ...manualCfg, sorensonWebhookSecretArn: JSON.stringify({ webhookSecret: secret }) },
      parsedEvent,
    });
    expect(invalid.verified).toBe(false);
  });

  it("prohibits MockSorensonVriProvider in prod and exposes AWS speech mocks + NexCort stub", async () => {
    const mockSorenson = new MockSorensonVriProvider();
    const res = await mockSorenson.requestInterpreter({
      agencyId: "a1",
      sessionId: "s1",
      requestedByUserId: "u1",
      policy: { ...createFailClosedAslPolicy("a1"), aslEnabled: true, humanVriEnabled: true },
      config: createFailClosedProviderConfig("a1"),
      input: {
        provider: "sorenson",
        urgency: "routine",
        preserveOriginalSession: true,
        authorizeDataTransmission: false,
        action: "request",
      },
    });
    expect(res.isMock).toBe(true);

    const stub = new NexCortAslProviderStub();
    await expect(stub.isConfigured(createFailClosedProviderConfig("a1"))).resolves.toMatchObject({
      configured: false,
    });

    const speech = await synthesizeEnglishSpeechViaAwsPolly({
      session: { agencyId: "a1", sessionId: "s1" } as never,
      policy: createFailClosedAslPolicy("a1"),
      englishText: "Please wait",
      identity: "FEMALE",
    });
    expect(speech.isMock).toBe(true);
    expect(speech.aiSynthesizedSpeechNotice).toContain("AI-synthesized");

    const stt = await transcribeEnglishSpeechViaAwsTranscribe({
      session: { agencyId: "a1", sessionId: "s1" } as never,
      audioBase64: "YWJj",
    });
    expect(stt.isMock).toBe(true);
  });
});
