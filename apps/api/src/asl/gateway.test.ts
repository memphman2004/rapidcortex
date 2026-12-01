import crypto from "crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createFailClosedAslPolicy,
  createFailClosedProviderConfig,
  type UserContext,
} from "rapid-cortex-shared";

vi.mock("../repositories/auditRepository.js", () => ({
  AuditRepository: class {
    create = vi.fn(async () => undefined);
  },
}));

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

import { aslCircuitBreakers } from "./circuit-breaker.js";
import { AslGatewayError, AslGatewayService } from "./gateway.js";
import { signAslPublicCallerToken, verifyAslPublicCallerToken } from "./public-token.js";
import { SignSpeakProvider } from "./providers/sign-speak-provider.js";
import { MockSorensonVriProvider } from "./providers/sorenson-vri-provider.js";
import { aslRateLimiter } from "./rate-limiter.js";
import { aslStore } from "./store.js";

function actor(overrides: Partial<UserContext> = {}): UserContext {
  return {
    userId: "user-1",
    agencyId: "agency-alpha",
    role: "dispatcher",
    email: "disp@agency-alpha.example",
    ...overrides,
  };
}

describe("AslGatewayService acceptance workflows & security", () => {
  const admin = actor({ role: "agencyadmin", userId: "admin-1" });
  const gateway = new AslGatewayService({
    signSpeak: new SignSpeakProvider(),
    sorenson: new MockSorensonVriProvider(),
  });

  beforeEach(async () => {
    aslCircuitBreakers.reset();
    aslRateLimiter.reset();
    // Seed approved non-emergency tenant policy on agency-alpha; keep agency-beta fail-closed
    await aslStore.putPolicy({
      ...createFailClosedAslPolicy("agency-alpha"),
      aslEnabled: true,
      automatedAslEnabled: true,
      automatedApprovalStatus: "APPROVED",
      humanVriEnabled: true,
    });
    await aslStore.putProviderConfig({
      ...createFailClosedProviderConfig("agency-alpha"),
      signSpeakEnabled: true,
      sorensonEnabled: true,
      sorensonMode: "APPROVED_MANUAL_HANDOFF",
      sorensonApprovedHandoffUrl: "https://express.sorenson.com/enterprise/room",
    });
  });

  it("enforces fail-closed default on unapproved tenants and blocks emergency automated ASL", async () => {
    await expect(
      gateway.createSession("agency-beta", actor({ agencyId: "agency-beta" }), {
        surface: "psap_cad",
        emergencyClassification: "non_emergency",
      }),
    ).rejects.toMatchObject({ normalized: { code: "POLICY_DISABLED" } });

    const { session } = await gateway.createSession("agency-alpha", actor(), {
      surface: "psap_cad",
      emergencyClassification: "emergency",
    });
    await expect(
      gateway.recognizeSign("agency-alpha", session.sessionId, "user-1", {
        videoUrl: "https://media.example/sign.mp4",
      }),
    ).rejects.toMatchObject({ normalized: { code: "EMERGENCY_AUTOMATED_BLOCKED" } });
  });

  it("executes full non-emergency bidirectional ASL workflows (SL2T, T2SL, Speech->ASL, ASL->Speech)", async () => {
    const { session, publicCallerToken } = await gateway.createSession("agency-alpha", actor(), {
      surface: "ivorie",
      emergencyClassification: "non_emergency",
      mode: "hybrid_with_escalation",
      isMinorParticipant: false,
      issuePublicCallerLink: true,
      publicCallerTtlMinutes: 30,
      requiresActionConfirmation: true,
    });
    expect(publicCallerToken).toBeTruthy();

    await gateway.recordConsent("agency-alpha", session.sessionId, "user-1", {
      granted: true,
      subjectType: "adult",
      consentMethod: "caller_web",
      disclosedAiGeneratedNotice: true,
      disclosedNoModelTraining: true,
    });

    // 1. ASL -> English text
    const sl2t = await gateway.recognizeSign("agency-alpha", session.sessionId, "user-1", {
      videoUrl: "https://media.example/caller.mp4",
    });
    expect(sl2t.segment?.translatedContent).toBeTruthy();
    expect(sl2t.segment?.aiGenerated).toBe(true);

    // 2. English text -> ASL avatar
    const t2sl = await gateway.generateAvatar("agency-alpha", session.sessionId, "user-1", {
      text: "Your city water permit request is received.",
    });
    expect(t2sl.segment?.direction).toBe("english_to_asl_avatar");

    // 3. Spoken English -> ASL avatar
    const speechToAsl = await gateway.processSpeechPipeline(
      "agency-alpha",
      session.sessionId,
      "user-1",
      {
        mode: "speech_to_asl",
        audioBase64: "YWJj",
      },
    );
    expect(speechToAsl.segment?.direction).toBe("speech_to_asl_avatar");

    // 4. ASL -> synthesized English speech (never auto-injected into call audio)
    const aslToSpeech = await gateway.processSpeechPipeline(
      "agency-alpha",
      session.sessionId,
      "user-1",
      {
        mode: "asl_to_speech",
        videoUrl: "https://media.example/caller2.mp4",
      },
    );
    expect(aslToSpeech.speech?.aiSynthesizedSpeechNotice).toContain("AI-synthesized");

    // Usage is attributed to agency-alpha without fabricated commercial prices
    const usage = await gateway.getUsageSummary("agency-alpha", currentPeriod());
    expect(
      usage.recognitionRequests + usage.avatarGenerationRequests + usage.speechSynthesisRequests,
    ).toBeGreaterThanOrEqual(4);
    expect(usage.estimatedVendorChargeUsd).toBeNull();
  });

  it("enforces K-12 minor consent, duplicate interpreter guard, escalation, and termination cleanup", async () => {
    const { session, publicCallerToken } = await gateway.createSession("agency-alpha", actor(), {
      surface: "k12",
      emergencyClassification: "non_emergency",
      mode: "hybrid_with_escalation",
      isMinorParticipant: true,
      issuePublicCallerLink: true,
      publicCallerTtlMinutes: 30,
      requiresActionConfirmation: true,
    });
    expect(session.state).toBe("AWAITING_CONSENT");

    // Cannot run automated ASL before minor/guardian consent is granted
    await expect(
      gateway.recognizeSign("agency-alpha", session.sessionId, "user-1", {
        videoUrl: "https://media.example/k12.mp4",
      }),
    ).rejects.toMatchObject({ normalized: { code: "CONSENT_REQUIRED" } });

    await gateway.recordConsent("agency-alpha", session.sessionId, "user-1", {
      granted: true,
      subjectType: "minor_with_guardian",
      consentMethod: "guardian_signed",
      disclosedAiGeneratedNotice: true,
      disclosedNoModelTraining: true,
      notes: "Guardian relation: Parent",
    });

    // Request qualified human interpreter
    const withInt = await gateway.handleInterpreterAction(
      "agency-alpha",
      session.sessionId,
      "user-1",
      {
        action: "request",
        urgency: "urgent",
      },
    );
    expect(withInt.interpreter?.connectionState).toBeTruthy();

    // Duplicate interpreter request prevented
    await expect(
      gateway.handleInterpreterAction("agency-alpha", session.sessionId, "user-1", {
        action: "request",
        urgency: "urgent",
      }),
    ).rejects.toMatchObject({ normalized: { code: "DUPLICATE_INTERPRETER_REQUEST" } });

    // Escalate preserving session
    const escalated = await gateway.escalateSession("agency-alpha", session.sessionId, "user-1", {
      reason: "Deaf caller requested human interpreter",
      urgency: "emergency",
    });
    expect(escalated.sessionId).toBe(session.sessionId);

    // Public token scopes strictly to session & is revoked after termination
    expect(publicCallerToken).toBeTruthy();
    const resolvedBefore = await gateway.resolvePublicCallerSession(publicCallerToken!);
    expect(resolvedBefore.view.sessionId).toBe(session.sessionId);

    const closed = await gateway.terminateSession("agency-alpha", session.sessionId, admin.userId);
    expect(closed.state).toBe("COMPLETED");

    await expect(gateway.resolvePublicCallerSession(publicCallerToken!)).rejects.toThrow(
      AslGatewayError,
    );
  });

  it("preserves caller session and returns accessibility alternatives during vendor outage / circuit breaker trip", async () => {
    const failingSignSpeak = new SignSpeakProvider({
      fetch: async () => {
        throw new Error("Sign-Speak 503 outage");
      },
    });
    const outageGateway = new AslGatewayService({
      signSpeak: failingSignSpeak,
      sorenson: new MockSorensonVriProvider(),
    });
    await aslStore.putProviderConfig({
      ...createFailClosedProviderConfig("agency-outage"),
      signSpeakEnabled: true,
      signSpeakV1SecretArn: JSON.stringify({ apiKey: "live-k" }),
    });
    await aslStore.putPolicy({
      ...createFailClosedAslPolicy("agency-outage"),
      aslEnabled: true,
      automatedAslEnabled: true,
      automatedApprovalStatus: "APPROVED",
    });

    const { session } = await outageGateway.createSession("agency-outage", actor({ agencyId: "agency-outage" }), {
      surface: "ivorie",
      emergencyClassification: "non_emergency",
      mode: "hybrid_with_escalation",
      isMinorParticipant: false,
      issuePublicCallerLink: true,
      publicCallerTtlMinutes: 30,
      requiresActionConfirmation: true,
    });
    await outageGateway.recordConsent("agency-outage", session.sessionId, "user-1", {
      granted: true,
      subjectType: "adult",
      consentMethod: "staff_verbal_logged",
      disclosedAiGeneratedNotice: true,
      disclosedNoModelTraining: true,
    });

    for (let i = 0; i < 3; i++) {
      await expect(
        outageGateway.recognizeSign("agency-outage", session.sessionId, "user-1", {
          videoUrl: "https://media.example/v.mp4",
        }),
      ).rejects.toThrow(AslGatewayError);
    }

    // Circuit breaker opens on subsequent call and preserves accessibility alternatives
    await expect(
      outageGateway.recognizeSign("agency-outage", session.sessionId, "user-1", {
        videoUrl: "https://media.example/v.mp4",
      }),
    ).rejects.toMatchObject({
      normalized: {
        code: "CIRCUIT_OPEN",
        accessibilityAlternatives: expect.arrayContaining([
          expect.stringContaining("Accessible two-way text communication"),
        ]),
      },
    });

    // Session stays preserved and accessible text fallback works during vendor outage
    const fallbackSeg = await outageGateway.addAccessibleTextFallback(
      "agency-outage",
      session.sessionId,
      "user-1",
      { text: "We are continuing via text while translation recovers.", speaker: "agency_staff" },
    );
    expect(fallbackSeg.translatedContent).toContain("continuing via text");
  });

  it("enforces public token tampering rejection, webhook replay protection, and announcement approval", async () => {
    const signed = await signAslPublicCallerToken({
      jti: "jti-123",
      agencyId: "agency-alpha",
      sessionId: "sess-xyz",
      ttlSeconds: 300,
    });
    expect(await verifyAslPublicCallerToken(signed.token)).toMatchObject({
      jti: "jti-123",
      agencyId: "agency-alpha",
      sessionId: "sess-xyz",
      scope: "asl_caller",
    });
    expect(await verifyAslPublicCallerToken(`${signed.token}tamper`)).toBeNull();

    // Webhook replay protection
    const secret = "wh-secret-1";
    await aslStore.putPolicy({
      ...createFailClosedAslPolicy("agency-wh"),
      aslEnabled: true,
      humanVriEnabled: true,
    });
    await aslStore.putProviderConfig({
      ...createFailClosedProviderConfig("agency-wh"),
      sorensonEnabled: true,
      sorensonMode: "APPROVED_MANUAL_HANDOFF",
      sorensonApprovedHandoffUrl: "https://express.sorenson.com/enterprise/ok",
      sorensonWebhookSecretArn: JSON.stringify({ webhookSecret: secret }),
    });
    const { session: whSession } = await gateway.createSession(
      "agency-wh",
      actor({ agencyId: "agency-wh" }),
      {
        surface: "psap_cad",
        emergencyClassification: "non_emergency",
        mode: "hybrid_with_escalation",
        isMinorParticipant: false,
        issuePublicCallerLink: false,
        publicCallerTtlMinutes: 30,
        requiresActionConfirmation: true,
      },
    );

    const ts = String(Date.now());
    const body = JSON.stringify({
      eventId: "replay-evt-1",
      eventType: "interpreter.connected",
      agencyId: "agency-wh",
      sessionId: whSession.sessionId,
      vendorSessionRef: "a-none",
      occurredAt: new Date().toISOString(),
    });
    const sig = crypto.createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");
    const first = await gateway.processSorensonWebhook({
      rawBody: body,
      signatureHeader: `sha256=${sig}`,
      timestampHeader: ts,
    });
    expect(first.deduplicated).toBe(false);

    const replay = await gateway.processSorensonWebhook({
      rawBody: body,
      signatureHeader: `sha256=${sig}`,
      timestampHeader: ts,
    });
    expect(replay).toEqual({ deduplicated: true, eventId: "replay-evt-1" });

    // Announcements require validation/approval before publishing
    const ann = await gateway.createAnnouncement("agency-alpha", admin, {
      surface: "transit",
      title: "Platform 3 Closure",
      englishText: "Northbound rail departs from Platform 4.",
    });
    expect(ann.validationStatus).toBe("PENDING_APPROVAL");
    const approved = await gateway.approveAnnouncement(
      "agency-alpha",
      ann.announcementId,
      admin,
      { approved: true, generateAvatar: true },
    );
    expect(approved.validationStatus).toBe("APPROVED");
  });
});

function currentPeriod(): string {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}
