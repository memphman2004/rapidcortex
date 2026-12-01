import {
  aslAnnouncementApproveSchema,
  aslAnnouncementCreateSchema,
  aslConsentBodySchema,
  aslPolicyUpdateSchema,
  aslProviderConfigPatchSchema,
  aslPublicCallerActionSchema,
  aslSorensonWebhookSchema,
  aslStreamControlSchema,
  aslTextFallbackSchema,
  assessEmergencyEscalationRequired,
  canTransitionAslSession,
  createAslSessionSchema,
  DEFAULT_ACCESSIBILITY_ALTERNATIVES,
  escalateAslSessionSchema,
  evaluateAslFeatureEnabled,
  evaluateAutomatedAslOperation,
  evaluateHumanVriOperation,
  generateAslAvatarSchema,
  hasDuplicateActiveInterpreterRequest,
  recognizeAslSchema,
  requestInterpreterSchema,
  requiresConsentForSurface,
  speechAslPipelineSchema,
  type AslAnnouncement,
  type AslConsentRecord,
  type AslNormalizedError,
  type AslProviderHealthStatus,
  type AslPublicCallerView,
  type AslSession,
  type AslSessionState,
  type AslTenantPolicy,
  type AslTenantProviderConfig,
  type AslTranscriptSegment,
  type AslUsagePeriodSummary,
  type CreateAslSessionInput,
  type UserContext,
} from "rapid-cortex-shared";
import { AUDIT_EVENT_TYPES } from "rapid-cortex-security";
import { env } from "../lib/env.js";
import { makeId } from "../lib/ids.js";
import { logAslEvent, recordAslAudit } from "./audit-redactor.js";
import { aslCircuitBreakers } from "./circuit-breaker.js";
import { aslRateLimiter } from "./rate-limiter.js";
import { hashAslPublicTokenId, signAslPublicCallerToken, verifyAslPublicCallerToken } from "./public-token.js";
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
import { aslStore, currentYmPeriod } from "./store.js";

export class AslGatewayError extends Error {
  constructor(public readonly normalized: AslNormalizedError) {
    super(normalized.message);
    this.name = "AslGatewayError";
  }
}

export interface AslGatewayDependencies {
  signSpeak?: SignSpeakProvider;
  sorenson?: SorensonVriProvider;
  nexCortStub?: NexCortAslProviderStub;
}

const defaultSignSpeak = new SignSpeakProvider();
const defaultSorenson = new SorensonVriProvider();
const defaultMockSorenson = new MockSorensonVriProvider();
const defaultNexCortStub = new NexCortAslProviderStub();

function pickSorensonProvider(deps: AslGatewayDependencies, config: AslTenantProviderConfig): SorensonVriProvider {
  if (deps.sorenson) return deps.sorenson;
  // Mock VRI provider is STRICTLY prohibited in production deployments.
  if (
    env.deploymentStage !== "prod" &&
    (env.aslMock || process.env.SORENSON_MOCK === "true") &&
    config.sorensonMode !== "EMBEDDED_API"
  ) {
    return defaultMockSorenson;
  }
  return defaultSorenson;
}

function assertTransition(session: AslSession, next: AslSessionState): void {
  if (session.state === next) return;
  if (!canTransitionAslSession(session.state, next)) {
    throw new AslGatewayError({
      code: "INVALID_STATE_TRANSITION",
      message: `Cannot transition ASL session from ${session.state} to ${next}.`,
      statusCode: 409,
      retryable: false,
    });
  }
}

function checkRateLimit(agencyId: string, operation: string, maxPerMin = 90): void {
  const res = aslRateLimiter.checkAndConsume(`${agencyId}:${operation}`, maxPerMin, 60_000);
  if (!res.allowed) {
    throw new AslGatewayError({
      code: "RATE_LIMITED",
      message: `Rate limit exceeded for ASL ${operation}. Retry after ${res.retryAfterSeconds}s.`,
      statusCode: 429,
      retryable: true,
    });
  }
}

function publicCallerBaseUrl(): string {
  return (env.appPublicBaseUrl || "http://localhost:3000").replace(/\/$/, "");
}

function toPublicView(
  session: AslSession,
  policy: AslTenantPolicy,
  segments: AslTranscriptSegment[],
): AslPublicCallerView {
  return {
    sessionId: session.sessionId,
    agencyId: session.agencyId,
    surface: session.surface,
    state: session.state,
    emergencyClassification: session.emergencyClassification,
    consentRequired: session.consentRequired,
    consentGranted: session.consentGranted,
    interpreterState: session.interpreter?.connectionState ?? "NONE",
    interpreterManualHandoffUrl: session.interpreter?.manualHandoffUrl,
    aiTranslationAvailable:
      policy.aslEnabled &&
      policy.automatedAslEnabled &&
      policy.automatedApprovalStatus === "APPROVED" &&
      (session.emergencyClassification === "non_emergency" || policy.automatedEmergencyAslEnabled),
    humanEscalationAvailable: policy.humanEscalationAlwaysAvailable,
    accessibilityAlternatives: [...DEFAULT_ACCESSIBILITY_ALTERNATIVES],
    segments,
    expiresAt: session.publicCallerExpiresAt ?? session.expiresAt,
  };
}

export class AslGatewayService {
  constructor(private readonly deps: AslGatewayDependencies = {}) {}

  private signSpeak(): SignSpeakProvider {
    return this.deps.signSpeak ?? defaultSignSpeak;
  }

  private nexCortStub(): NexCortAslProviderStub {
    return this.deps.nexCortStub ?? defaultNexCortStub;
  }

  async getPolicy(agencyId: string): Promise<AslTenantPolicy> {
    return aslStore.getPolicy(agencyId);
  }

  async updatePolicy(
    agencyId: string,
    actor: UserContext,
    rawBody: unknown,
  ): Promise<AslTenantPolicy> {
    const patch = aslPolicyUpdateSchema.parse(rawBody);
    const current = await aslStore.getPolicy(agencyId);
    const next: AslTenantPolicy = {
      ...current,
      ...patch,
      agencyId,
      updatedAt: new Date().toISOString(),
      updatedBy: actor.userId,
    };
    await aslStore.putPolicy(next);
    await recordAslAudit({
      agencyId,
      actorId: actor.userId,
      type: AUDIT_EVENT_TYPES.ASL_POLICY_UPDATED,
      resourceType: "agency",
      resourceId: agencyId,
      details: {
        aslEnabled: next.aslEnabled,
        automatedAslEnabled: next.automatedAslEnabled,
        automatedEmergencyAslEnabled: next.automatedEmergencyAslEnabled,
        humanVriEnabled: next.humanVriEnabled,
        automatedApprovalStatus: next.automatedApprovalStatus,
      },
    });
    return next;
  }

  async getProviderConfig(agencyId: string): Promise<AslTenantProviderConfig> {
    return aslStore.getProviderConfig(agencyId);
  }

  async updateProviderConfig(
    agencyId: string,
    actor: UserContext,
    rawBody: unknown,
  ): Promise<AslTenantProviderConfig> {
    const patch = aslProviderConfigPatchSchema.parse(rawBody);
    const current = await aslStore.getProviderConfig(agencyId);
    const next: AslTenantProviderConfig = {
      ...current,
      ...patch,
      agencyId,
      updatedAt: new Date().toISOString(),
      updatedBy: actor.userId,
    };
    await aslStore.putProviderConfig(next);
    await recordAslAudit({
      agencyId,
      actorId: actor.userId,
      type: AUDIT_EVENT_TYPES.ASL_PROVIDER_CONFIG_UPDATED,
      resourceType: "agency",
      resourceId: agencyId,
      details: {
        signSpeakEnabled: next.signSpeakEnabled,
        signSpeakApiGeneration: next.signSpeakApiGeneration,
        sorensonEnabled: next.sorensonEnabled,
        sorensonMode: next.sorensonMode,
        hasSignSpeakV1Arn: Boolean(next.signSpeakV1SecretArn),
        hasSignSpeakLegacyArn: Boolean(next.signSpeakLegacySecretArn),
        hasSorensonSecretArn: Boolean(next.sorensonSecretArn),
      },
    });
    return next;
  }

  async createSession(
    agencyId: string,
    actor: UserContext,
    rawBody: CreateAslSessionInput,
  ): Promise<{ session: AslSession; publicCallerToken?: string; publicCallerUrl?: string }> {
    checkRateLimit(agencyId, "createSession", 60);
    const rawInput = createAslSessionSchema.parse(rawBody);
    const policy = await aslStore.getPolicy(agencyId);
    const enabledCheck = evaluateAslFeatureEnabled(policy);
    if (!enabledCheck.allowed) {
      await recordAslAudit({
        agencyId,
        actorId: actor.userId,
        type: AUDIT_EVENT_TYPES.ASL_POLICY_DENIED,
        resourceType: "agency",
        resourceId: agencyId,
        details: { surface: rawInput.surface, code: enabledCheck.error?.code },
      });
      throw new AslGatewayError(enabledCheck.error!);
    }

    const now = new Date();
    const sessionId = makeId("asl");
    const consentRequired = requiresConsentForSurface(
      rawInput.surface,
      rawInput.isMinorParticipant,
      policy,
    );
    const initialState: AslSessionState = consentRequired ? "AWAITING_CONSENT" : "ACTIVE";
    const expiresAt = new Date(now.getTime() + 4 * 3600_000).toISOString();

    let publicCallerToken: string | undefined;
    let publicCallerUrl: string | undefined;
    let publicCallerTokenId: string | undefined;
    let publicCallerExpiresAt: string | undefined;

    if (rawInput.issuePublicCallerLink) {
      const jti = makeId("asljti");
      const signed = await signAslPublicCallerToken({
        jti,
        agencyId,
        sessionId,
        ttlSeconds: rawInput.publicCallerTtlMinutes * 60,
      });
      publicCallerToken = signed.token;
      publicCallerTokenId = signed.tokenHash;
      publicCallerExpiresAt = signed.expiresAt;
      publicCallerUrl = `${publicCallerBaseUrl()}/asl/caller/${encodeURIComponent(publicCallerToken)}`;
    }

    const session: AslSession = {
      sessionId,
      agencyId,
      surface: rawInput.surface,
      emergencyClassification: rawInput.emergencyClassification,
      mode: rawInput.mode,
      state: initialState,
      providerConnectionState: "CONNECTED",
      automatedProvider: policy.automatedAslEnabled ? "sign_speak" : undefined,
      incidentId: rawInput.incidentId,
      callAssistSessionId: rawInput.callAssistSessionId,
      visionSessionId: rawInput.visionSessionId,
      campusCode: rawInput.campusCode,
      venueCode: rawInput.venueCode,
      transitCode: rawInput.transitCode,
      hospitalId: rawInput.hospitalId,
      createdByUserId: actor.userId,
      isMinorParticipant: rawInput.isMinorParticipant,
      consentRequired,
      consentGranted: !consentRequired,
      requiresActionConfirmation: rawInput.requiresActionConfirmation,
      requiresHumanEscalationBanner:
        rawInput.emergencyClassification !== "non_emergency",
      escalationNotice:
        rawInput.emergencyClassification !== "non_emergency"
          ? "Emergency/urgent session: automated ASL is fail-closed by default; human interpretation & accessible text remain ready without delaying emergency response."
          : undefined,
      publicCallerTokenId,
      publicCallerExpiresAt,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      expiresAt,
    };

    await aslStore.putSession(session);
    await recordAslAudit({
      agencyId,
      actorId: actor.userId,
      type: AUDIT_EVENT_TYPES.ASL_SESSION_CREATED,
      sessionId,
      incidentId: session.incidentId,
      details: {
        surface: session.surface,
        emergencyClassification: session.emergencyClassification,
        consentRequired: session.consentRequired,
        state: session.state,
      },
    });
    return { session, publicCallerToken, publicCallerUrl };
  }

  async getSession(agencyId: string, sessionId: string): Promise<AslSession> {
    const session = await aslStore.getSession(agencyId, sessionId);
    if (!session) {
      throw new AslGatewayError({
        code: "SESSION_NOT_FOUND",
        message: "ASL session not found for tenant.",
        statusCode: 404,
        retryable: false,
      });
    }
    if (Date.parse(session.expiresAt) <= Date.now() && session.state !== "COMPLETED" && session.state !== "EXPIRED") {
      const expired: AslSession = {
        ...session,
        state: "EXPIRED",
        providerConnectionState: "DISCONNECTED",
        updatedAt: new Date().toISOString(),
      };
      await aslStore.putSession(expired);
      return expired;
    }
    return session;
  }

  async listSessions(agencyId: string, limit = 50): Promise<AslSession[]> {
    return aslStore.listSessions(agencyId, limit);
  }

  async recordConsent(
    agencyId: string,
    sessionId: string,
    actorId: string,
    rawBody: unknown,
  ): Promise<AslSession> {
    const parsed = aslConsentBodySchema.parse(rawBody);
    const session = await this.getSession(agencyId, sessionId);
    if (session.isMinorParticipant && parsed.granted && parsed.subjectType === "adult") {
      throw new AslGatewayError({
        code: "CONSENT_REQUIRED",
        message: "Minor participant sessions require guardian or proxy emergency accessibility consent.",
        statusCode: 400,
        retryable: false,
      });
    }
    const consent: AslConsentRecord = {
      consentId: makeId("aslconsent"),
      agencyId,
      sessionId,
      granted: parsed.granted,
      subjectType: parsed.subjectType,
      consentMethod: parsed.consentMethod,
      disclosedAiGeneratedNotice: parsed.disclosedAiGeneratedNotice,
      disclosedNoModelTraining: parsed.disclosedNoModelTraining,
      recordedByUserId: actorId,
      recordedAt: new Date().toISOString(),
      notes: parsed.notes,
    };
    await aslStore.putConsent(consent);

    const nextState: AslSessionState = parsed.granted
      ? session.state === "AWAITING_CONSENT"
        ? "ACTIVE"
        : session.state
      : session.state;
    const updated: AslSession = {
      ...session,
      consentGranted: parsed.granted,
      consentRecordId: consent.consentId,
      state: nextState,
      updatedAt: new Date().toISOString(),
    };
    await aslStore.putSession(updated);
    await recordAslAudit({
      agencyId,
      actorId,
      type: AUDIT_EVENT_TYPES.ASL_CONSENT_RECORDED,
      sessionId,
      incidentId: session.incidentId,
      details: { granted: parsed.granted, subjectType: parsed.subjectType, consentMethod: parsed.consentMethod },
    });
    return updated;
  }

  async recognizeSign(
    agencyId: string,
    sessionId: string,
    actorId: string,
    rawBody: unknown,
  ): Promise<{
    session: AslSession;
    segment?: AslTranscriptSegment;
    batchPending?: boolean;
    batchId?: string;
    escalationRecommended: boolean;
    escalationReasons: string[];
  }> {
    checkRateLimit(agencyId, "recognize", 120);
    const input = recognizeAslSchema.parse(rawBody);
    const session = await this.getSession(agencyId, sessionId);
    const policy = await aslStore.getPolicy(agencyId);
    const config = await aslStore.getProviderConfig(agencyId);

    const evalRes = evaluateAutomatedAslOperation({
      policy,
      session,
      operation: "recognize",
    });
    if (!evalRes.allowed) {
      await recordAslAudit({
        agencyId,
        actorId,
        type: AUDIT_EVENT_TYPES.ASL_POLICY_DENIED,
        sessionId,
        incidentId: session.incidentId,
        details: { operation: "recognize", code: evalRes.error?.code },
      });
      throw new AslGatewayError(evalRes.error!);
    }

    const usage = await aslStore.getUsage(agencyId);
    if (
      policy.monthlyTranslationMinutesLimit > 0 &&
      usage.translationMinutes >= policy.monthlyTranslationMinutesLimit
    ) {
      throw new AslGatewayError({
        code: "USAGE_LIMIT_REACHED",
        message: "Monthly ASL translation minute quota reached for agency.",
        statusCode: 429,
        retryable: false,
      });
    }

    const cb = aslCircuitBreakers.canExecute("sign_speak");
    if (!cb.allowed) {
      const degraded = await this.markDegraded(session, "Sign-Speak circuit breaker OPEN.");
      throw new AslGatewayError({
        code: "CIRCUIT_OPEN",
        message: "Sign-Speak temporarily bypassed by circuit breaker; use human VRI or accessible text.",
        statusCode: 503,
        provider: "sign_speak",
        retryable: true,
        accessibilityAlternatives: [...DEFAULT_ACCESSIBILITY_ALTERNATIVES],
        details: { sessionState: degraded.state },
      });
    }

    try {
      const res = await this.signSpeak().recognizeSign({
        agencyId,
        sessionId,
        config,
        input,
      });
      aslCircuitBreakers.recordSuccess("sign_speak", res.latencyMs);

      if (res.status === "batch_pending") {
        await aslStore.recordUsageDelta(
          agencyId,
          { recognitionRequests: 1, latencyMs: res.latencyMs },
          policy.monthlyCostAlertThresholdUsd,
        );
        return {
          session,
          batchPending: true,
          batchId: res.batchId,
          escalationRecommended: false,
          escalationReasons: [],
        };
      }

      const escalation = assessEmergencyEscalationRequired({
        emergencyClassification: session.emergencyClassification,
        confidence: res.confidence,
        minConfidenceThreshold: policy.minConfidenceThreshold,
        translatedText: res.englishText,
      });

      const segment: AslTranscriptSegment = {
        segmentId: makeId("aslseg"),
        sessionId,
        agencyId,
        direction: "asl_to_english",
        speakerRole: "deaf_user",
        provider: "sign_speak",
        originalContent: input.videoUrl ? "[ASL Video Clip Reference]" : "[ASL Video Frame Sequence]",
        translatedContent: res.englishText,
        aiGenerated: true,
        synthesizedAudioGenerated: false,
        cadVerified: false,
        confidence: res.confidence,
        rawLogConfidence: res.rawLogConfidence,
        lowConfidenceWarning:
          res.confidence !== undefined && res.confidence < policy.minConfidenceThreshold,
        timestampStartSec: res.timestampStartSec,
        timestampEndSec: res.timestampEndSec,
        providerModelVersion: res.modelVersion,
        providerFeedbackId: res.feedbackId,
        isMock: res.isMock,
        createdAt: new Date().toISOString(),
      };
      await aslStore.putSegment(segment);

      const seconds = Math.max(2, Math.round(input.durationSeconds ?? 4));
      await aslStore.recordUsageDelta(
        agencyId,
        {
          translationSeconds: seconds,
          recognitionRequests: 1,
          latencyMs: res.latencyMs,
        },
        policy.monthlyCostAlertThresholdUsd,
      );

      let updatedSession = session;
      if (escalation.mustOfferHumanEscalation) {
        updatedSession = {
          ...session,
          requiresHumanEscalationBanner: true,
          escalationNotice: escalation.reasons.join(" "),
          updatedAt: new Date().toISOString(),
        };
        await aslStore.putSession(updatedSession);
      }

      await recordAslAudit({
        agencyId,
        actorId,
        type: AUDIT_EVENT_TYPES.ASL_RECOGNITION_EXECUTED,
        sessionId,
        incidentId: session.incidentId,
        details: {
          segmentId: segment.segmentId,
          confidence: segment.confidence,
          lowConfidenceWarning: segment.lowConfidenceWarning,
          isMock: segment.isMock,
          apiGeneration: res.apiGeneration,
        },
      });

      return {
        session: updatedSession,
        segment,
        escalationRecommended: escalation.mustOfferHumanEscalation,
        escalationReasons: escalation.reasons,
      };
    } catch (err) {
      const normalized =
        err instanceof SignSpeakVendorError
          ? err.normalized
          : {
              code: "VENDOR_UNAVAILABLE" as const,
              message: err instanceof Error ? err.message : "Sign-Speak recognition failed",
              statusCode: 503,
              provider: "sign_speak" as const,
              retryable: true,
              accessibilityAlternatives: [...DEFAULT_ACCESSIBILITY_ALTERNATIVES],
            };
      const cbState = aslCircuitBreakers.recordFailure("sign_speak", env.aslVendorTimeoutMs);
      await aslStore.recordUsageDelta(
        agencyId,
        { recognitionRequests: 1, failedRequests: 1, latencyMs: env.aslVendorTimeoutMs },
        policy.monthlyCostAlertThresholdUsd,
      );
      await this.markDegraded(session, normalized.message);
      if (cbState.justOpened) {
        await recordAslAudit({
          agencyId,
          actorId,
          type: AUDIT_EVENT_TYPES.ASL_CIRCUIT_OPENED,
          sessionId,
          details: { provider: "sign_speak" },
        });
      }
      throw new AslGatewayError(normalized);
    }
  }

  async generateAvatar(
    agencyId: string,
    sessionId: string,
    actorId: string,
    rawBody: unknown,
  ): Promise<{
    session: AslSession;
    segment?: AslTranscriptSegment;
    batchPending?: boolean;
    batchId?: string;
    videoBase64Preview?: string;
  }> {
    checkRateLimit(agencyId, "generateAvatar", 60);
    const input = generateAslAvatarSchema.parse(rawBody);
    const session = await this.getSession(agencyId, sessionId);
    const policy = await aslStore.getPolicy(agencyId);
    const config = await aslStore.getProviderConfig(agencyId);

    const evalRes = evaluateAutomatedAslOperation({
      policy,
      session,
      operation: "avatar",
    });
    if (!evalRes.allowed) {
      await recordAslAudit({
        agencyId,
        actorId,
        type: AUDIT_EVENT_TYPES.ASL_POLICY_DENIED,
        sessionId,
        details: { operation: "avatar", code: evalRes.error?.code },
      });
      throw new AslGatewayError(evalRes.error!);
    }

    if (
      session.requiresActionConfirmation &&
      (session.surface === "ivorie" || session.surface === "campus" || session.surface === "venue" || session.surface === "transit") &&
      !input.userConfirmedAction &&
      /\b(submit|confirm|appointment|dispatched|emergency|evacuate)\b/i.test(input.text ?? "")
    ) {
      throw new AslGatewayError({
        code: "CONFIRMATION_REQUIRED",
        message: "Consequential non-emergency action/announcement text requires explicit operator or user confirmation before avatar rendering.",
        statusCode: 400,
        retryable: false,
      });
    }

    try {
      const res = await this.signSpeak().produceSignAvatar({
        agencyId,
        sessionId,
        config,
        input,
      });
      aslCircuitBreakers.recordSuccess("sign_speak", res.latencyMs);

      if (res.status === "batch_pending") {
        await aslStore.recordUsageDelta(
          agencyId,
          { avatarGenerationRequests: 1, latencyMs: res.latencyMs },
          policy.monthlyCostAlertThresholdUsd,
        );
        return { session, batchPending: true, batchId: res.batchId };
      }

      const sourceText =
        input.text ?? input.timestampedEnglish?.map((w) => w.word).join(" ") ?? "";
      const segment: AslTranscriptSegment = {
        segmentId: makeId("aslseg"),
        sessionId,
        agencyId,
        direction: "english_to_asl_avatar",
        speakerRole: "agency_staff",
        provider: "sign_speak",
        originalContent: sourceText,
        translatedContent: `[AI ASL Avatar Generated (${input.identity})]: ${sourceText}`,
        aiGenerated: true,
        synthesizedAudioGenerated: false,
        cadVerified: false,
        providerModelVersion: res.modelVersion,
        artifactUrl: res.videoUrl,
        artifactExpiresAt: res.videoUrl
          ? new Date(Date.now() + 300_000).toISOString()
          : undefined,
        isMock: res.isMock,
        createdAt: new Date().toISOString(),
      };
      await aslStore.putSegment(segment);
      await aslStore.recordUsageDelta(
        agencyId,
        {
          translationSeconds: Math.max(2, Math.round(sourceText.length / 12)),
          avatarGenerationRequests: 1,
          latencyMs: res.latencyMs,
        },
        policy.monthlyCostAlertThresholdUsd,
      );
      await recordAslAudit({
        agencyId,
        actorId,
        type: AUDIT_EVENT_TYPES.ASL_AVATAR_GENERATED,
        sessionId,
        incidentId: session.incidentId,
        details: { segmentId: segment.segmentId, isMock: segment.isMock },
      });

      return {
        session,
        segment,
        videoBase64Preview: res.videoBase64Preview,
      };
    } catch (err) {
      const normalized =
        err instanceof SignSpeakVendorError
          ? err.normalized
          : {
              code: "VENDOR_UNAVAILABLE" as const,
              message: err instanceof Error ? err.message : "Avatar generation failed",
              statusCode: 503,
              provider: "sign_speak" as const,
              retryable: true,
              accessibilityAlternatives: [...DEFAULT_ACCESSIBILITY_ALTERNATIVES],
            };
      aslCircuitBreakers.recordFailure("sign_speak", env.aslVendorTimeoutMs);
      await aslStore.recordUsageDelta(
        agencyId,
        { avatarGenerationRequests: 1, failedRequests: 1 },
        policy.monthlyCostAlertThresholdUsd,
      );
      throw new AslGatewayError(normalized);
    }
  }

  async processSpeechPipeline(
    agencyId: string,
    sessionId: string,
    actorId: string,
    rawBody: unknown,
  ) {
    checkRateLimit(agencyId, "speech", 60);
    const input = speechAslPipelineSchema.parse(rawBody);
    const session = await this.getSession(agencyId, sessionId);
    const policy = await aslStore.getPolicy(agencyId);
    const config = await aslStore.getProviderConfig(agencyId);

    const evalRes = evaluateAutomatedAslOperation({
      policy,
      session,
      operation: input.mode === "asl_to_speech" ? "speech_synthesis" : "avatar",
      approveAudioInjection: input.approveAudioInjection,
    });
    if (!evalRes.allowed) {
      throw new AslGatewayError(evalRes.error!);
    }

    if (input.mode === "asl_to_speech") {
      // Step 1: ASL video -> English text via Sign-Speak
      const rec = await this.recognizeSign(agencyId, sessionId, actorId, {
        videoUrl: input.videoUrl,
        videoBase64: input.videoBase64,
        signLanguage: "ase",
        language: "en",
      });
      if (!rec.segment) {
        return {
          mode: input.mode,
          batchPending: rec.batchPending,
          batchId: rec.batchId,
          session: rec.session,
        };
      }

      // Step 2: English text -> AWS Polly (or Sign-Speak produce-speech)
      const speechOut =
        input.voiceEngine === "sign_speak" && this.signSpeak().produceSpeech
          ? await this.signSpeak()
              .produceSpeech({
                config,
                text: rec.segment.translatedContent,
                identity: input.identity,
              })
              .then((s) => ({
                audioUrl: s.audioUrl,
                contentType: s.contentType,
                durationMs: s.durationMs,
                engine: "sign_speak" as const,
                aiSynthesizedSpeechNotice:
                  "AI-synthesized English speech generated from ASL translation (not human interpreter voice).",
                isMock: s.isMock,
              }))
          : await synthesizeEnglishSpeechViaAwsPolly({
              session,
              policy,
              englishText: rec.segment.translatedContent,
              identity: input.identity,
            });

      const speechSegment: AslTranscriptSegment = {
        ...rec.segment,
        segmentId: makeId("aslseg"),
        direction: "asl_to_speech",
        synthesizedAudioGenerated: true,
        artifactUrl: speechOut.audioUrl,
        artifactExpiresAt: speechOut.audioUrl
          ? new Date(Date.now() + 300_000).toISOString()
          : undefined,
        createdAt: new Date().toISOString(),
      };
      await aslStore.putSegment(speechSegment);
      await aslStore.recordUsageDelta(
        agencyId,
        { speechSynthesisRequests: 1 },
        policy.monthlyCostAlertThresholdUsd,
      );
      await recordAslAudit({
        agencyId,
        actorId,
        type: AUDIT_EVENT_TYPES.ASL_SPEECH_PIPELINE_EXECUTED,
        sessionId,
        details: {
          mode: "asl_to_speech",
          engine: speechOut.engine,
          audioInjectedIntoCallChannel: false,
        },
      });
      return {
        mode: input.mode,
        session: rec.session,
        segment: speechSegment,
        speech: speechOut,
      };
    }

    // speech_to_asl: English speech -> AWS Transcribe / Sign-Speak STT -> Sign-Speak ASL avatar
    let englishText = input.spokenEnglishText ?? "";
    let sttEngine: "aws_transcribe" | "sign_speak" | "direct_text" | "mock" = "direct_text";
    if (!englishText && input.audioBase64) {
      if (input.sttEngine === "sign_speak" && this.signSpeak().recognizeSpeech) {
        const stt = await this.signSpeak().recognizeSpeech({
          config,
          audioBase64: input.audioBase64,
        });
        englishText = stt.englishText;
        sttEngine = stt.isMock ? "mock" : "sign_speak";
      } else {
        const stt = await transcribeEnglishSpeechViaAwsTranscribe({
          session,
          audioBase64: input.audioBase64,
        });
        englishText = stt.englishText;
        sttEngine = stt.engine;
      }
    }

    const avatarOut = await this.generateAvatar(agencyId, sessionId, actorId, {
      text: englishText,
      identity: input.identity,
      userConfirmedAction: true,
    });
    if (avatarOut.segment) {
      const updatedSeg: AslTranscriptSegment = {
        ...avatarOut.segment,
        direction: "speech_to_asl_avatar",
        originalContent: `[Spoken English (${sttEngine})]: ${englishText}`,
      };
      await aslStore.putSegment(updatedSeg);
      avatarOut.segment = updatedSeg;
    }
    await recordAslAudit({
      agencyId,
      actorId,
      type: AUDIT_EVENT_TYPES.ASL_SPEECH_PIPELINE_EXECUTED,
      sessionId,
      details: { mode: "speech_to_asl", sttEngine },
    });
    return {
      mode: input.mode,
      sttEngine,
      englishText,
      ...avatarOut,
    };
  }

  async controlStream(
    agencyId: string,
    sessionId: string,
    actorId: string,
    rawBody: unknown,
  ) {
    const input = aslStreamControlSchema.parse(rawBody);
    const session = await this.getSession(agencyId, sessionId);
    const policy = await aslStore.getPolicy(agencyId);
    const config = await aslStore.getProviderConfig(agencyId);

    const evalRes = evaluateAutomatedAslOperation({
      policy,
      session,
      operation: "stream",
    });
    if (!evalRes.allowed) {
      throw new AslGatewayError(evalRes.error!);
    }

    const mediation = await this.signSpeak().prepareStreamingSession({
      agencyId,
      sessionId,
      config,
      transport: input.transport,
    });
    return {
      action: input.action,
      sessionId,
      mediation,
    };
  }

  async handleInterpreterAction(
    agencyId: string,
    sessionId: string,
    actorId: string,
    rawBody: unknown,
  ): Promise<AslSession> {
    checkRateLimit(agencyId, "interpreter", 30);
    const input = requestInterpreterSchema.parse(rawBody);
    const session = await this.getSession(agencyId, sessionId);
    const policy = await aslStore.getPolicy(agencyId);
    const config = await aslStore.getProviderConfig(agencyId);
    const provider = pickSorensonProvider(this.deps, config);

    if (input.action === "request" || input.action === "reconnect") {
      const evalRes = evaluateHumanVriOperation(policy);
      if (!evalRes.allowed) {
        await recordAslAudit({
          agencyId,
          actorId,
          type: AUDIT_EVENT_TYPES.ASL_POLICY_DENIED,
          sessionId,
          details: { operation: "interpreter.request", code: evalRes.error?.code },
        });
        throw new AslGatewayError(evalRes.error!);
      }

      if (input.action === "request" && hasDuplicateActiveInterpreterRequest(session.interpreter)) {
        throw new AslGatewayError({
          code: "DUPLICATE_INTERPRETER_REQUEST",
          message: "An active or pending human ASL interpreter request already exists on this session.",
          statusCode: 409,
          provider: "sorenson",
          retryable: false,
        });
      }

      let assignment;
      try {
        assignment = await provider.requestInterpreter({
          agencyId,
          sessionId,
          requestedByUserId: actorId,
          policy,
          config,
          input,
        });
        aslCircuitBreakers.recordSuccess("sorenson", 25);
      } catch (err) {
        const normalized =
          err instanceof SorensonVriError
            ? err.normalized
            : {
                code: "VENDOR_UNAVAILABLE" as const,
                message: err instanceof Error ? err.message : "Sorenson VRI unavailable",
                statusCode: 503,
                provider: "sorenson" as const,
                retryable: true,
                accessibilityAlternatives: [...DEFAULT_ACCESSIBILITY_ALTERNATIVES],
              };
        aslCircuitBreakers.recordFailure("sorenson", 1000);
        // Preserve active caller session & display accessibility alternatives
        const degraded = await this.markDegraded(session, normalized.message);
        throw new AslGatewayError({
          ...normalized,
          details: { preservedSessionId: degraded.sessionId, preservedState: degraded.state },
        });
      }

      const nextState: AslSessionState =
        assignment.connectionState === "UNAVAILABLE"
          ? "DEGRADED"
          : input.action === "reconnect"
            ? "RECONNECTING"
            : "AWAITING_INTERPRETER";
      const updated: AslSession = {
        ...session,
        humanProvider: "sorenson",
        state: canTransitionAslSession(session.state, nextState) ? nextState : session.state,
        interpreter: assignment,
        updatedAt: new Date().toISOString(),
      };
      await aslStore.putSession(updated);
      await aslStore.recordUsageDelta(
        agencyId,
        { interpreterRequests: 1 },
        policy.monthlyCostAlertThresholdUsd,
      );
      await recordAslAudit({
        agencyId,
        actorId,
        type: AUDIT_EVENT_TYPES.ASL_INTERPRETER_REQUESTED,
        sessionId,
        incidentId: session.incidentId,
        details: {
          mode: assignment.mode,
          connectionState: assignment.connectionState,
          urgency: assignment.urgency,
          isMock: assignment.isMock,
        },
      });
      return updated;
    }

    if (!session.interpreter) {
      throw new AslGatewayError({
        code: "VALIDATION_ERROR",
        message: "No interpreter assignment exists on this ASL session.",
        statusCode: 400,
        retryable: false,
      });
    }

    if (input.action === "connect") {
      try {
        const nextAssignment = await provider.connectInterpreter({
          agencyId,
          sessionId,
          assignment: session.interpreter,
          config,
        });
        const updated: AslSession = {
          ...session,
          state:
            nextAssignment.connectionState === "CONNECTED" &&
            canTransitionAslSession(session.state, "ACTIVE")
              ? "ACTIVE"
              : session.state,
          interpreter: nextAssignment,
          updatedAt: new Date().toISOString(),
        };
        await aslStore.putSession(updated);
        if (nextAssignment.connectionState === "CONNECTED") {
          await recordAslAudit({
            agencyId,
            actorId,
            type: AUDIT_EVENT_TYPES.ASL_INTERPRETER_CONNECTED,
            sessionId,
            details: { isMock: nextAssignment.isMock },
          });
        }
        return updated;
      } catch (err) {
        if (err instanceof SorensonVriError) throw new AslGatewayError(err.normalized);
        throw err;
      }
    }

    if (input.action === "cancel") {
      const nextAssignment = await provider.cancelInterpreterRequest({
        agencyId,
        sessionId,
        assignment: session.interpreter,
        reason: input.reason,
        config,
      });
      const updated: AslSession = {
        ...session,
        interpreter: nextAssignment,
        state: canTransitionAslSession(session.state, "ACTIVE") ? "ACTIVE" : session.state,
        updatedAt: new Date().toISOString(),
      };
      await aslStore.putSession(updated);
      await recordAslAudit({
        agencyId,
        actorId,
        type: AUDIT_EVENT_TYPES.ASL_INTERPRETER_CANCELLED,
        sessionId,
        details: { reason: input.reason },
      });
      return updated;
    }

    // end
    const endedAssignment = await provider.endInterpretationSession({
      agencyId,
      sessionId,
      assignment: session.interpreter,
      reason: input.reason,
      config,
    });
    const durationSec = endedAssignment.connectedAt
      ? Math.max(
          0,
          Math.round((Date.now() - Date.parse(endedAssignment.connectedAt)) / 1000),
        )
      : 0;
    await aslStore.recordUsageDelta(
      agencyId,
      { interpreterSeconds: durationSec },
      policy.monthlyCostAlertThresholdUsd,
    );
    const updated: AslSession = {
      ...session,
      interpreter: endedAssignment,
      updatedAt: new Date().toISOString(),
    };
    await aslStore.putSession(updated);
    return updated;
  }

  async escalateSession(
    agencyId: string,
    sessionId: string,
    actorId: string,
    rawBody: unknown,
  ): Promise<AslSession> {
    const input = escalateAslSessionSchema.parse(rawBody);
    const session = await this.getSession(agencyId, sessionId);
    assertTransition(session, "ESCALATING");

    const escalatingSession: AslSession = {
      ...session,
      state: "ESCALATING",
      requiresHumanEscalationBanner: true,
      escalationNotice: input.reason,
      updatedAt: new Date().toISOString(),
    };
    await aslStore.putSession(escalatingSession);

    await recordAslAudit({
      agencyId,
      actorId,
      type: AUDIT_EVENT_TYPES.ASL_ESCALATION_TRIGGERED,
      sessionId,
      incidentId: session.incidentId,
      details: { reason: input.reason, urgency: input.urgency },
    });

    const policy = await aslStore.getPolicy(agencyId);
    const config = await aslStore.getProviderConfig(agencyId);
    if (!policy.humanVriEnabled) {
      // Preserve session in ESCALATING / DEGRADED with manual accessibility alternatives
      return {
        ...escalatingSession,
        state: "DEGRADED",
        escalationNotice:
          `${input.reason} — Human VRI is not contracted/enabled for this tenant; preserve caller session and use 711/TTY or text fallback.`,
      };
    }

    // Trigger interpreter request if none active yet
    if (hasDuplicateActiveInterpreterRequest(escalatingSession.interpreter)) {
      return escalatingSession;
    }

    try {
      return await this.handleInterpreterAction(agencyId, sessionId, actorId, {
        provider: "sorenson",
        urgency: input.urgency,
        preserveOriginalSession: input.preserveOriginalSession,
        authorizeDataTransmission: input.authorizeInterpreterDataShare,
        action: "request",
        reason: input.reason,
      });
    } catch (err) {
      if (err instanceof AslGatewayError) {
        logAslEvent(
          "asl.escalation_fallback_preserved",
          {
            agencyId,
            sessionId,
            code: err.normalized.code,
          },
          "warn",
        );
        return this.markDegraded(
          escalatingSession,
          `${err.normalized.message} Caller session preserved with accessible text and manual alternatives.`,
        );
      }
      throw err;
    }
  }

  async addAccessibleTextFallback(
    agencyId: string,
    sessionId: string,
    actorId: string,
    rawBody: unknown,
  ): Promise<AslTranscriptSegment> {
    const input = aslTextFallbackSchema.parse(rawBody);
    const session = await this.getSession(agencyId, sessionId);
    const segment: AslTranscriptSegment = {
      segmentId: makeId("aslseg"),
      sessionId,
      agencyId,
      direction: "text_fallback",
      speakerRole: input.speaker,
      provider: "accessible_text",
      originalContent: input.text,
      translatedContent: input.text,
      aiGenerated: false,
      synthesizedAudioGenerated: false,
      cadVerified: false,
      confirmedByUser: input.confirmedByUser,
      isMock: false,
      createdAt: new Date().toISOString(),
    };
    await aslStore.putSegment(segment);
    await recordAslAudit({
      agencyId,
      actorId,
      type: AUDIT_EVENT_TYPES.ASL_TEXT_FALLBACK_SENT,
      sessionId,
      incidentId: session.incidentId,
      details: { speakerRole: input.speaker },
    });
    return segment;
  }

  async getTranscript(agencyId: string, sessionId: string): Promise<AslTranscriptSegment[]> {
    await this.getSession(agencyId, sessionId);
    return aslStore.listSegments(agencyId, sessionId);
  }

  async terminateSession(
    agencyId: string,
    sessionId: string,
    actorId: string,
    reason?: string,
  ): Promise<AslSession> {
    const session = await this.getSession(agencyId, sessionId);
    const config = await aslStore.getProviderConfig(agencyId);
    const provider = pickSorensonProvider(this.deps, config);

    if (
      session.interpreter &&
      session.interpreter.connectionState !== "ENDED" &&
      session.interpreter.connectionState !== "CANCELLED"
    ) {
      await provider.endInterpretationSession({
        agencyId,
        sessionId,
        assignment: session.interpreter,
        reason: reason ?? "ASL session terminated",
        config,
      });
    }

    // Cleanup ephemeral media references & revoke public caller link
    await aslStore.deleteSessionMediaReferences(agencyId, sessionId);
    await aslStore.revokePublicTokenRecord(agencyId, sessionId);

    const terminalState: AslSessionState =
      session.state === "CREATED" || session.state === "AWAITING_CONSENT"
        ? "CANCELLED"
        : "COMPLETED";
    const updated: AslSession = {
      ...session,
      state: canTransitionAslSession(session.state, terminalState)
        ? terminalState
        : "COMPLETED",
      providerConnectionState: "DISCONNECTED",
      publicCallerTokenId: undefined,
      publicCallerExpiresAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await aslStore.putSession(updated);
    await recordAslAudit({
      agencyId,
      actorId,
      type: AUDIT_EVENT_TYPES.ASL_SESSION_COMPLETED,
      sessionId,
      incidentId: session.incidentId,
      details: { reason: reason ?? "terminated", mediaRefsCleared: true, tokenRevoked: true },
    });
    return updated;
  }

  async getProvidersStatus(agencyId: string): Promise<AslProviderHealthStatus[]> {
    const policy = await aslStore.getPolicy(agencyId);
    const config = await aslStore.getProviderConfig(agencyId);

    const ssCfg = await this.signSpeak().isConfigured(config);
    const ssMetrics = aslCircuitBreakers.getMetrics("sign_speak");

    const sorProvider = pickSorensonProvider(this.deps, config);
    const sorStatus = await sorProvider.checkConfiguration(policy, config);
    const sorMetrics = aslCircuitBreakers.getMetrics("sorenson");

    const nxStatus = await this.nexCortStub().isConfigured(config);

    return [
      {
        providerId: "sign_speak",
        category: "automated_translation",
        displayName: this.signSpeak().displayName,
        configured: ssCfg.configured && policy.automatedAslEnabled,
        enabledByPolicy: policy.automatedAslEnabled,
        mode: config.signSpeakApiGeneration,
        healthy: ssMetrics.circuitState === "CLOSED",
        circuitState: ssMetrics.circuitState,
        failureRate: ssMetrics.failureRate,
        avgLatencyMs: ssMetrics.avgLatencyMs,
        lastCheckedAt: ssMetrics.lastCheckedAt,
        credentialsSource: ssCfg.credentialsSource,
        capabilities: this.signSpeak().capabilities,
        readinessNotes: ssCfg.notes,
        blocker: ssCfg.blocker,
      },
      {
        providerId: "sorenson",
        category: "human_vri",
        displayName: sorProvider.displayName,
        configured: sorStatus.configured,
        enabledByPolicy: policy.humanVriEnabled,
        mode: sorStatus.mode,
        healthy: sorMetrics.circuitState === "CLOSED",
        circuitState: sorMetrics.circuitState,
        failureRate: sorMetrics.failureRate,
        avgLatencyMs: sorMetrics.avgLatencyMs,
        lastCheckedAt: sorMetrics.lastCheckedAt,
        credentialsSource: sorStatus.credentialsSource,
        capabilities: sorProvider.capabilities,
        readinessNotes: sorStatus.readinessNotes,
        blocker: sorStatus.blocker,
      },
      {
        providerId: "nex_cort_asl",
        category: "future_proprietary",
        displayName: this.nexCortStub().displayName,
        configured: nxStatus.configured,
        enabledByPolicy: false,
        mode: "FUTURE_STUB",
        healthy: true,
        circuitState: "CLOSED",
        failureRate: 0,
        avgLatencyMs: 0,
        lastCheckedAt: new Date().toISOString(),
        credentialsSource: "unconfigured",
        capabilities: this.nexCortStub().capabilities,
        readinessNotes: nxStatus.notes,
        blocker: nxStatus.blocker,
      },
    ];
  }

  async getUsageSummary(agencyId: string, period = currentYmPeriod()): Promise<AslUsagePeriodSummary> {
    return aslStore.getUsage(agencyId, period);
  }

  async resolvePublicCallerSession(token: string): Promise<{
    claims: { agencyId: string; sessionId: string; jti: string };
    view: AslPublicCallerView;
  }> {
    const claims = await verifyAslPublicCallerToken(token);
    if (!claims) {
      throw new AslGatewayError({
        code: "TOKEN_EXPIRED_OR_INVALID",
        message: "Public ASL caller token is invalid or expired.",
        statusCode: 401,
        retryable: false,
      });
    }
    const session = await this.getSession(claims.agencyId, claims.sessionId);
    if (
      !session.publicCallerTokenId ||
      session.publicCallerTokenId !== hashAslPublicTokenId(claims.jti) ||
      session.state === "COMPLETED" ||
      session.state === "CANCELLED" ||
      session.state === "EXPIRED"
    ) {
      throw new AslGatewayError({
        code: "TOKEN_EXPIRED_OR_INVALID",
        message: "ASL session link has been revoked or completed.",
        statusCode: 401,
        retryable: false,
      });
    }
    const policy = await aslStore.getPolicy(claims.agencyId);
    const segments = await aslStore.listSegments(claims.agencyId, claims.sessionId);
    return {
      claims: { agencyId: claims.agencyId, sessionId: claims.sessionId, jti: claims.jti },
      view: toPublicView(session, policy, segments),
    };
  }

  async executePublicCallerAction(token: string, rawBody: unknown): Promise<AslPublicCallerView> {
    const { claims } = await this.resolvePublicCallerSession(token);
    const input = aslPublicCallerActionSchema.parse(rawBody);
    const actorId = `public_caller:${claims.jti}`;

    if (input.action === "consent" && input.consent) {
      await this.recordConsent(claims.agencyId, claims.sessionId, actorId, input.consent);
    } else if (input.action === "text_message" && input.text) {
      await this.addAccessibleTextFallback(claims.agencyId, claims.sessionId, actorId, {
        speaker: "deaf_user",
        text: input.text,
        confirmedByUser: true,
      });
    } else if (input.action === "recognize_clip" && input.videoBase64) {
      await this.recognizeSign(claims.agencyId, claims.sessionId, actorId, {
        videoBase64: input.videoBase64,
        signLanguage: "ase",
        language: "en",
      });
    } else if (input.action === "request_interpreter") {
      await this.escalateSession(claims.agencyId, claims.sessionId, actorId, {
        reason: "Deaf caller requested qualified human ASL interpreter.",
        urgency: input.urgency === "routine" ? "urgent" : (input.urgency ?? "urgent"),
        preserveOriginalSession: true,
        authorizeInterpreterDataShare: false,
      });
    } else {
      throw new AslGatewayError({
        code: "VALIDATION_ERROR",
        message: "Missing required payload for public caller ASL action.",
        statusCode: 400,
        retryable: false,
      });
    }

    const refreshed = await this.resolvePublicCallerSession(token);
    return refreshed.view;
  }

  async processSorensonWebhook(params: {
    rawBody: string;
    signatureHeader?: string;
    timestampHeader?: string;
  }) {
    const parsed = aslSorensonWebhookSchema.parse(JSON.parse(params.rawBody));
    const config = await aslStore.getProviderConfig(parsed.agencyId);
    const provider = pickSorensonProvider(this.deps, config);
    const authCheck = await provider.processAuthenticatedEvent({
      rawBody: params.rawBody,
      signatureHeader: params.signatureHeader,
      timestampHeader: params.timestampHeader,
      config,
      parsedEvent: parsed,
    });
    if (!authCheck.verified) {
      throw new AslGatewayError({
        code: "WEBHOOK_AUTH_FAILED",
        message: authCheck.reason ?? "Webhook authentication failed",
        statusCode: 401,
        provider: "sorenson",
        retryable: false,
      });
    }

    const fresh = await aslStore.checkAndMarkWebhookReplay(parsed.agencyId, parsed.eventId);
    if (!fresh) {
      return { deduplicated: true, eventId: parsed.eventId };
    }

    const session = await this.getSession(parsed.agencyId, parsed.sessionId);
    const currentAssignment = session.interpreter ?? {
      requestId: makeId("vri"),
      provider: "sorenson" as const,
      mode: config.sorensonMode,
      connectionState: "REQUESTED" as const,
      urgency: "urgent" as const,
      preserveOriginalSession: true,
      authorizeDataTransmission: true,
      requestedByUserId: "webhook:sorenson",
      requestedAt: parsed.occurredAt,
      fallbackAlternativesShown: [...DEFAULT_ACCESSIBILITY_ALTERNATIVES],
      isMock: false,
    };

    let nextState = currentAssignment.connectionState;
    if (parsed.eventType === "interpreter.assigned") nextState = "AWAITING_ACCEPTANCE";
    if (parsed.eventType === "interpreter.connected" || parsed.eventType === "interpreter.reconnected") {
      nextState = "CONNECTED";
    }
    if (parsed.eventType === "interpreter.disconnected") nextState = "RECONNECTING";
    if (parsed.eventType === "session.ended") nextState = "ENDED";
    if (parsed.eventType === "session.unavailable") nextState = "UNAVAILABLE";

    const updated: AslSession = {
      ...session,
      state:
        nextState === "CONNECTED" && canTransitionAslSession(session.state, "ACTIVE")
          ? "ACTIVE"
          : nextState === "UNAVAILABLE"
            ? "DEGRADED"
            : session.state,
      interpreter: {
        ...currentAssignment,
        connectionState: nextState,
        interpreterDisplayName:
          parsed.interpreterDisplayName ?? currentAssignment.interpreterDisplayName,
        vendorSessionRef: parsed.vendorSessionRef ?? currentAssignment.vendorSessionRef,
        connectedAt:
          nextState === "CONNECTED"
            ? currentAssignment.connectedAt ?? parsed.occurredAt
            : currentAssignment.connectedAt,
      },
      updatedAt: new Date().toISOString(),
    };
    await aslStore.putSession(updated);

    if (parsed.billedMinutes && parsed.billedMinutes > 0) {
      const policy = await aslStore.getPolicy(parsed.agencyId);
      await aslStore.recordUsageDelta(
        parsed.agencyId,
        { interpreterSeconds: Math.round(parsed.billedMinutes * 60) },
        policy.monthlyCostAlertThresholdUsd,
      );
    }
    await recordAslAudit({
      agencyId: parsed.agencyId,
      actorId: "webhook:sorenson",
      type: AUDIT_EVENT_TYPES.ASL_WEBHOOK_PROCESSED,
      sessionId: parsed.sessionId,
      details: { eventId: parsed.eventId, eventType: parsed.eventType, nextState },
    });
    return { deduplicated: false, eventId: parsed.eventId, sessionState: updated.state };
  }

  async createAnnouncement(
    agencyId: string,
    actor: UserContext,
    rawBody: unknown,
  ): Promise<AslAnnouncement> {
    const input = aslAnnouncementCreateSchema.parse(rawBody);
    const announcement: AslAnnouncement = {
      announcementId: makeId("aslann"),
      agencyId,
      surface: input.surface,
      title: input.title,
      englishText: input.englishText,
      validationStatus: input.submitForValidation ? "PENDING_APPROVAL" : "DRAFT",
      createdByUserId: actor.userId,
      createdAt: new Date().toISOString(),
    };
    await aslStore.putAnnouncement(announcement);
    return announcement;
  }

  async listAnnouncements(agencyId: string): Promise<AslAnnouncement[]> {
    return aslStore.listAnnouncements(agencyId);
  }

  async approveAnnouncement(
    agencyId: string,
    announcementId: string,
    actor: UserContext,
    rawBody: unknown,
  ): Promise<AslAnnouncement> {
    const input = aslAnnouncementApproveSchema.parse(rawBody);
    const existing = await aslStore.getAnnouncement(agencyId, announcementId);
    if (!existing) {
      throw new AslGatewayError({
        code: "SESSION_NOT_FOUND",
        message: "ASL announcement not found for tenant.",
        statusCode: 404,
        retryable: false,
      });
    }
    if (!input.approved) {
      const rejected: AslAnnouncement = {
        ...existing,
        validationStatus: "REJECTED",
        approvedByUserId: actor.userId,
        approvedAt: new Date().toISOString(),
      };
      await aslStore.putAnnouncement(rejected);
      return rejected;
    }

    let avatarVideoUrl: string | undefined;
    if (input.generateAvatar) {
      const policy = await aslStore.getPolicy(agencyId);
      const config = await aslStore.getProviderConfig(agencyId);
      if (policy.aslEnabled && policy.automatedAslEnabled && policy.automatedApprovalStatus === "APPROVED") {
        const res = await this.signSpeak().produceSignAvatar({
          agencyId,
          sessionId: announcementId,
          config,
          input: {
            text: existing.englishText,
            requestClass: "BLOCKING",
            identity: "FEMALE",
            userConfirmedAction: true,
          },
        });
        avatarVideoUrl = res.videoUrl;
      }
    }

    const approved: AslAnnouncement = {
      ...existing,
      validationStatus: "APPROVED",
      approvedByUserId: actor.userId,
      approvedAt: new Date().toISOString(),
      avatarVideoUrl,
    };
    await aslStore.putAnnouncement(approved);
    await recordAslAudit({
      agencyId,
      actorId: actor.userId,
      type: AUDIT_EVENT_TYPES.ASL_ANNOUNCEMENT_APPROVED,
      resourceType: "agency",
      resourceId: announcementId,
      details: { surface: approved.surface, generatedAvatar: Boolean(avatarVideoUrl) },
    });
    return approved;
  }

  private async markDegraded(session: AslSession, notice: string): Promise<AslSession> {
    if (session.state === "COMPLETED" || session.state === "CANCELLED" || session.state === "EXPIRED") {
      return session;
    }
    const updated: AslSession = {
      ...session,
      state: canTransitionAslSession(session.state, "DEGRADED") ? "DEGRADED" : session.state,
      providerConnectionState: "DEGRADED",
      requiresHumanEscalationBanner: true,
      escalationNotice: notice,
      updatedAt: new Date().toISOString(),
    };
    await aslStore.putSession(updated);
    return updated;
  }
}

export const aslGateway = new AslGatewayService();
