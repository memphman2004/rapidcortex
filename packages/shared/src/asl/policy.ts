import type {
  AslEmergencyClassification,
  AslInterpreterAssignment,
  AslNormalizedError,
  AslProductSurface,
  AslSession,
  AslTenantPolicy,
  AslTenantProviderConfig,
} from "./types.js";

/**
 * Fail-closed default tenant policy for NexCort iQ Translate — ASL.
 * Production deployments must NEVER enable automated ASL or emergency AI avatar
 * until legal, security, and accessibility approvals are explicitly recorded.
 */
export function createFailClosedAslPolicy(
  agencyId: string,
  updatedBy = "system:fail-closed-default",
): AslTenantPolicy {
  return {
    agencyId,
    aslEnabled: false,
    automatedAslEnabled: false,
    automatedEmergencyAslEnabled: false,
    emergencyAvatarEnabled: false,
    humanVriEnabled: false,
    humanEscalationAlwaysAvailable: true,
    modelTrainingDataSharingEnabled: false,
    allowSpeechPlaybackInjectionIntoCallAudio: false,
    requireMinorConsent: true,
    mediaRetentionHours: 24,
    minConfidenceThreshold: 0.65,
    monthlyTranslationMinutesLimit: 500,
    monthlyInterpreterMinutesLimit: 300,
    monthlyCostAlertThresholdUsd: 500,
    automatedApprovalStatus: "NOT_APPROVED",
    updatedAt: new Date().toISOString(),
    updatedBy,
  };
}

export function createFailClosedProviderConfig(
  agencyId: string,
  updatedBy = "system:fail-closed-default",
): AslTenantProviderConfig {
  return {
    agencyId,
    signSpeakEnabled: false,
    signSpeakApiGeneration: "v1_bearer",
    signSpeakEntitlementVerified: false,
    signSpeakDataRetentionMode: "zero_retention",
    sorensonEnabled: false,
    sorensonMode: "NOT_CONFIGURED",
    sorensonDocsApproved: false,
    sorensonContractTestsPassed: false,
    nexCortAslEnabled: false,
    updatedAt: new Date().toISOString(),
    updatedBy,
  };
}

export const DEFAULT_ACCESSIBILITY_ALTERNATIVES: readonly string[] = [
  "Accessible two-way text communication inside NexCort iQ",
  "711 Telecommunications Relay Service / TTY/RTT dispatch fallback",
  "Agency-approved manual VRI handoff / contracted qualified ASL interpreter",
  "Direct dispatch continuation — emergency response is NEVER blocked waiting for ASL",
];

export function requiresConsentForSurface(
  surface: AslProductSurface,
  isMinorParticipant: boolean,
  policy: AslTenantPolicy,
): boolean {
  if (isMinorParticipant && policy.requireMinorConsent) return true;
  if (surface === "k12") return true;
  if (surface === "iq_vision" || surface === "ivorie" || surface === "field") return true;
  return false;
}

export function isEmergencyOrAmbiguous(classification: AslEmergencyClassification): boolean {
  return classification === "emergency" || classification === "urgent_ambiguous";
}

export interface PolicyEvaluationResult {
  allowed: boolean;
  error?: AslNormalizedError;
}

export function evaluateAslFeatureEnabled(policy: AslTenantPolicy): PolicyEvaluationResult {
  if (!policy.aslEnabled) {
    return {
      allowed: false,
      error: {
        code: "POLICY_DISABLED",
        message: "NexCort iQ Translate — ASL is disabled until tenant onboarding and governance approval are completed.",
        statusCode: 403,
        retryable: false,
        accessibilityAlternatives: [...DEFAULT_ACCESSIBILITY_ALTERNATIVES],
      },
    };
  }
  return { allowed: true };
}

export function evaluateAutomatedAslOperation(params: {
  policy: AslTenantPolicy;
  session: Pick<AslSession, "emergencyClassification" | "consentRequired" | "consentGranted" | "interpreter">;
  operation: "recognize" | "avatar" | "speech_synthesis" | "stream";
  approveAudioInjection?: boolean;
}): PolicyEvaluationResult {
  const base = evaluateAslFeatureEnabled(params.policy);
  if (!base.allowed) return base;

  // Never downgrade an active or connected human VRI session to AI translation.
  if (
    params.session.interpreter &&
    (params.session.interpreter.connectionState === "CONNECTED" ||
      params.session.interpreter.connectionState === "CONNECTING" ||
      params.session.interpreter.connectionState === "AWAITING_ACCEPTANCE")
  ) {
    return {
      allowed: false,
      error: {
        code: "NO_DOWNGRADE_TO_AI",
        message: "Active or pending human VRI sessions must not silently downgrade to automated ASL translation.",
        statusCode: 409,
        retryable: false,
      },
    };
  }

  if (params.session.consentRequired && !params.session.consentGranted) {
    return {
      allowed: false,
      error: {
        code: "CONSENT_REQUIRED",
        message: "Explicit participant (or guardian for minors) consent is required before ASL media processing.",
        statusCode: 403,
        retryable: false,
        accessibilityAlternatives: [...DEFAULT_ACCESSIBILITY_ALTERNATIVES],
      },
    };
  }

  if (!params.policy.automatedAslEnabled || params.policy.automatedApprovalStatus !== "APPROVED") {
    return {
      allowed: false,
      error: {
        code: "POLICY_DISABLED",
        message: "Automated ASL is disabled pending documented non-emergency approval and tenant enablement.",
        statusCode: 403,
        retryable: false,
        accessibilityAlternatives: [...DEFAULT_ACCESSIBILITY_ALTERNATIVES],
      },
    };
  }

  if (isEmergencyOrAmbiguous(params.session.emergencyClassification)) {
    if (params.operation === "avatar" && !params.policy.emergencyAvatarEnabled) {
      return {
        allowed: false,
        error: {
          code: "EMERGENCY_AVATAR_BLOCKED",
          message: "AI ASL avatars are disabled for emergency and urgent/ambiguous contacts. Route to qualified human interpretation or accessible text.",
          statusCode: 403,
          retryable: false,
          accessibilityAlternatives: [...DEFAULT_ACCESSIBILITY_ALTERNATIVES],
        },
      };
    }
    if (!params.policy.automatedEmergencyAslEnabled) {
      return {
        allowed: false,
        error: {
          code: "EMERGENCY_AUTOMATED_BLOCKED",
          message: "Automated ASL translation is disabled for emergency or urgent/ambiguous workflows. Use qualified human VRI or accessible text fallback.",
          statusCode: 403,
          retryable: false,
          accessibilityAlternatives: [...DEFAULT_ACCESSIBILITY_ALTERNATIVES],
        },
      };
    }
  }

  if (
    params.operation === "speech_synthesis" &&
    params.approveAudioInjection &&
    !params.policy.allowSpeechPlaybackInjectionIntoCallAudio
  ) {
    return {
      allowed: false,
      error: {
        code: "AUDIO_INJECTION_BLOCKED",
        message: "Injecting synthesized speech into emergency/call audio channels is blocked without explicit agency control approval.",
        statusCode: 403,
        retryable: false,
      },
    };
  }

  return { allowed: true };
}

export function evaluateHumanVriOperation(policy: AslTenantPolicy): PolicyEvaluationResult {
  const base = evaluateAslFeatureEnabled(policy);
  if (!base.allowed) return base;
  if (!policy.humanVriEnabled) {
    return {
      allowed: false,
      error: {
        code: "POLICY_DISABLED",
        message: "Human VRI interpretation is enabled only for contracted and approved tenants.",
        statusCode: 403,
        retryable: false,
        accessibilityAlternatives: [...DEFAULT_ACCESSIBILITY_ALTERNATIVES],
      },
    };
  }
  return { allowed: true };
}

export function hasDuplicateActiveInterpreterRequest(
  interpreter: AslInterpreterAssignment | undefined,
): boolean {
  if (!interpreter) return false;
  return (
    interpreter.connectionState === "REQUESTED" ||
    interpreter.connectionState === "AWAITING_ACCEPTANCE" ||
    interpreter.connectionState === "CONNECTING" ||
    interpreter.connectionState === "CONNECTED" ||
    interpreter.connectionState === "MANUAL_HANDOFF_READY"
  );
}

/**
 * Emergency classification must NEVER rely exclusively on machine-translated signing.
 */
export function assessEmergencyEscalationRequired(params: {
  emergencyClassification: AslEmergencyClassification;
  confidence?: number;
  minConfidenceThreshold: number;
  translatedText?: string;
}): { mustOfferHumanEscalation: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (isEmergencyOrAmbiguous(params.emergencyClassification)) {
    reasons.push("Emergency or urgent/ambiguous interaction requires qualified human interpretation path.");
  }
  if (params.confidence !== undefined && params.confidence < params.minConfidenceThreshold) {
    reasons.push(
      `Automated ASL confidence (${Math.round(params.confidence * 100)}%) is below threshold (${Math.round(params.minConfidenceThreshold * 100)}%).`,
    );
  }
  const urgentKeywords = /\b(help|911|emergency|hurt|bleeding|gun|weapon|fire|chest pain|breathe|suicide|overdose|assault)\b/i;
  if (params.translatedText && urgentKeywords.test(params.translatedText)) {
    reasons.push("Potentially urgent content detected — confirm directly with human operator/interpreter.");
  }
  return {
    mustOfferHumanEscalation: reasons.length > 0,
    reasons,
  };
}
