import { describe, expect, it } from "vitest";
import {
  ASL_SESSION_TRANSITIONS,
  assessEmergencyEscalationRequired,
  canApproveAslAnnouncement,
  canEscalateAslToHuman,
  canManageAslPolicy,
  canStartAslSession,
  canTransitionAslSession,
  canViewAslUsageAndStatus,
  createFailClosedAslPolicy,
  createFailClosedProviderConfig,
  createAslSessionSchema,
  evaluateAslFeatureEnabled,
  evaluateAutomatedAslOperation,
  evaluateHumanVriOperation,
  hasDuplicateActiveInterpreterRequest,
  normalizeSignSpeakConfidence,
  requiresConsentForSurface,
  signSpeakLegacyRecognizeSignRequestSchema,
  signSpeakV1TranslationRequestSchema,
} from "./index.js";

describe("packages/shared ASL state machine, policy, and contracts", () => {
  it("enforces fail-closed default policy and provider configuration", () => {
    const policy = createFailClosedAslPolicy("agency-1");
    expect(policy.aslEnabled).toBe(false);
    expect(policy.automatedAslEnabled).toBe(false);
    expect(policy.automatedEmergencyAslEnabled).toBe(false);
    expect(policy.emergencyAvatarEnabled).toBe(false);
    expect(policy.humanVriEnabled).toBe(false);
    expect(policy.modelTrainingDataSharingEnabled).toBe(false);
    expect(policy.allowSpeechPlaybackInjectionIntoCallAudio).toBe(false);
    expect(policy.automatedApprovalStatus).toBe("NOT_APPROVED");
    expect(evaluateAslFeatureEnabled(policy).allowed).toBe(false);

    const cfg = createFailClosedProviderConfig("agency-1");
    expect(cfg.signSpeakEnabled).toBe(false);
    expect(cfg.sorensonEnabled).toBe(false);
    expect(cfg.sorensonMode).toBe("NOT_CONFIGURED");
    expect(cfg.nexCortAslEnabled).toBe(false);
  });

  it("validates state machine transitions and rejects terminal regression", () => {
    expect(canTransitionAslSession("CREATED", "AWAITING_AUTHORIZATION")).toBe(true);
    expect(canTransitionAslSession("CREATED", "AWAITING_CONSENT")).toBe(true);
    expect(canTransitionAslSession("AWAITING_CONSENT", "CONNECTING")).toBe(true);
    expect(canTransitionAslSession("CONNECTING", "ACTIVE")).toBe(true);
    expect(canTransitionAslSession("ACTIVE", "AWAITING_INTERPRETER")).toBe(true);
    expect(canTransitionAslSession("AWAITING_INTERPRETER", "ESCALATING")).toBe(true);
    expect(canTransitionAslSession("ACTIVE", "COMPLETED")).toBe(true);

    expect(canTransitionAslSession("COMPLETED", "ACTIVE")).toBe(false);
    expect(canTransitionAslSession("CANCELLED", "CONNECTING")).toBe(false);
    expect(canTransitionAslSession("EXPIRED", "ACTIVE")).toBe(false);
    expect(ASL_SESSION_TRANSITIONS.COMPLETED).toEqual([]);
  });

  it("blocks automated emergency ASL, unapproved audio injection, and AI downgrade of human VRI", () => {
    const policy = {
      ...createFailClosedAslPolicy("agency-1"),
      aslEnabled: true,
      automatedAslEnabled: true,
      automatedApprovalStatus: "APPROVED" as const,
      humanVriEnabled: true,
    };

    const emergencyCheck = evaluateAutomatedAslOperation({
      policy,
      session: {
        emergencyClassification: "emergency",
        consentRequired: false,
        consentGranted: true,
      },
      operation: "recognize",
    });
    expect(emergencyCheck.allowed).toBe(false);
    expect(emergencyCheck.error?.code).toBe("EMERGENCY_AUTOMATED_BLOCKED");

    const avatarEmergencyCheck = evaluateAutomatedAslOperation({
      policy: { ...policy, automatedEmergencyAslEnabled: true },
      session: {
        emergencyClassification: "emergency",
        consentRequired: false,
        consentGranted: true,
      },
      operation: "avatar",
    });
    expect(avatarEmergencyCheck.allowed).toBe(false);
    expect(avatarEmergencyCheck.error?.code).toBe("EMERGENCY_AVATAR_BLOCKED");

    const audioCheck = evaluateAutomatedAslOperation({
      policy,
      session: {
        emergencyClassification: "non_emergency",
        consentRequired: false,
        consentGranted: true,
      },
      operation: "speech_synthesis",
      approveAudioInjection: true,
    });
    expect(audioCheck.allowed).toBe(false);
    expect(audioCheck.error?.code).toBe("AUDIO_INJECTION_BLOCKED");

    const downgradeCheck = evaluateAutomatedAslOperation({
      policy,
      session: {
        emergencyClassification: "non_emergency",
        consentRequired: false,
        consentGranted: true,
        interpreter: {
          assignmentId: "int-1",
          providerId: "sorenson",
          connectionState: "CONNECTED",
          requestedAt: new Date().toISOString(),
        },
      },
      operation: "recognize",
    });
    expect(downgradeCheck.allowed).toBe(false);
    expect(downgradeCheck.error?.code).toBe("NO_DOWNGRADE_TO_AI");
  });

  it("enforces human VRI eligibility, duplicate interpreter checks, and minor consent", () => {
    const policy = createFailClosedAslPolicy("agency-1");
    expect(evaluateHumanVriOperation({ ...policy, aslEnabled: true }).allowed).toBe(false);
    expect(
      evaluateHumanVriOperation({ ...policy, aslEnabled: true, humanVriEnabled: true }).allowed,
    ).toBe(true);

    expect(requiresConsentForSurface("k12", false, policy)).toBe(true);
    expect(requiresConsentForSurface("psap_cad", true, policy)).toBe(true);
    expect(requiresConsentForSurface("psap_cad", false, policy)).toBe(false);

    expect(
      hasDuplicateActiveInterpreterRequest({
        assignmentId: "int-1",
        providerId: "sorenson",
        connectionState: "REQUESTED",
        requestedAt: new Date().toISOString(),
      }),
    ).toBe(true);
    expect(
      hasDuplicateActiveInterpreterRequest({
        assignmentId: "int-1",
        providerId: "sorenson",
        connectionState: "ENDED",
        requestedAt: new Date().toISOString(),
      }),
    ).toBe(false);
  });

  it("normalizes Sign-Speak log-prob and percentage confidences and flags low-confidence escalation", () => {
    expect(normalizeSignSpeakConfidence(-0.2231).linear).toBeGreaterThan(0.79);
    expect(normalizeSignSpeakConfidence(82).linear).toBeCloseTo(0.82, 2);
    expect(normalizeSignSpeakConfidence(0.42).linear).toBeCloseTo(0.42, 2);

    const lowConf = assessEmergencyEscalationRequired({
      emergencyClassification: "non_emergency",
      confidence: 0.41,
      minConfidenceThreshold: 0.65,
      translatedText: "hello",
    });
    expect(lowConf.mustOfferHumanEscalation).toBe(true);

    const urgentKeyword = assessEmergencyEscalationRequired({
      emergencyClassification: "non_emergency",
      confidence: 0.92,
      minConfidenceThreshold: 0.65,
      translatedText: "Someone is not breathing and has chest pain",
    });
    expect(urgentKeyword.mustOfferHumanEscalation).toBe(true);
  });

  it("keeps Sign-Speak v1 and legacy schemas separate and validates role helpers", () => {
    const v1 = signSpeakV1TranslationRequestSchema.parse({
      model: "slr-4-md",
      input: { url: "https://media.example/sample.mp4" },
      sign_language: "ase",
      language: "en",
    });
    expect(v1.model).toBe("slr-4-md");

    const legacy = signSpeakLegacyRecognizeSignRequestSchema.parse({
      payload: "YWJj",
      request_class: "BLOCKING",
      single_recognition_mode: true,
    });
    expect(legacy.request_class).toBe("BLOCKING");

    expect(() =>
      createAslSessionSchema.parse({ surface: "invalid_surface" }),
    ).toThrow();

    const guest = { role: "VENUE_GUEST_SERVICES", agencyId: "a1" };
    const dispatcher = { role: "dispatcher", agencyId: "a1" };
    const analyst = { role: "analyst", agencyId: "a1" };
    const admin = { role: "agencyadmin", agencyId: "a1" };

    expect(canStartAslSession(dispatcher, "a1")).toBe(true);
    expect(canStartAslSession(dispatcher, "a2")).toBe(false);
    expect(canStartAslSession(guest, "a1")).toBe(false);
    expect(canEscalateAslToHuman(guest, "a1")).toBe(true);
    expect(canManageAslPolicy(dispatcher, "a1")).toBe(false);
    expect(canManageAslPolicy(admin, "a1")).toBe(true);
    expect(canViewAslUsageAndStatus(analyst, "a1")).toBe(true);
    expect(canApproveAslAnnouncement(dispatcher, "a1")).toBe(false);
    expect(canApproveAslAnnouncement(admin, "a1")).toBe(true);
  });
});
