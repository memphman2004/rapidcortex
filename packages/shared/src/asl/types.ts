/**
 * NexCort iQ Translate — ASL
 * Canonical shared domain types, session lifecycle state machine, governance policy,
 * provider capabilities, and usage/reconciliation structures.
 */

export const NEXCORT_IQ_ASL_TITLE = "NexCort iQ Translate — ASL" as const;
export const NEXCORT_IQ_BRAND = "NexCort iQ" as const;
export const NEXCORT_IQ_TAGLINE = "Intelligence at the Speed of Response" as const;

export const ASL_SESSION_STATES = [
  "CREATED",
  "AWAITING_AUTHORIZATION",
  "AWAITING_CONSENT",
  "CONNECTING",
  "ACTIVE",
  "AWAITING_INTERPRETER",
  "ESCALATING",
  "RECONNECTING",
  "DEGRADED",
  "COMPLETED",
  "CANCELLED",
  "FAILED",
  "EXPIRED",
] as const;

export type AslSessionState = (typeof ASL_SESSION_STATES)[number];

export const ASL_TERMINAL_STATES: readonly AslSessionState[] = [
  "COMPLETED",
  "CANCELLED",
  "FAILED",
  "EXPIRED",
] as const;

export const ASL_SESSION_TRANSITIONS: Record<AslSessionState, readonly AslSessionState[]> = {
  CREATED: [
    "AWAITING_AUTHORIZATION",
    "AWAITING_CONSENT",
    "CONNECTING",
    "AWAITING_INTERPRETER",
    "CANCELLED",
    "FAILED",
    "EXPIRED",
  ],
  AWAITING_AUTHORIZATION: [
    "AWAITING_CONSENT",
    "CONNECTING",
    "AWAITING_INTERPRETER",
    "DEGRADED",
    "CANCELLED",
    "FAILED",
    "EXPIRED",
  ],
  AWAITING_CONSENT: [
    "CONNECTING",
    "ACTIVE",
    "AWAITING_INTERPRETER",
    "DEGRADED",
    "CANCELLED",
    "FAILED",
    "EXPIRED",
  ],
  CONNECTING: [
    "ACTIVE",
    "AWAITING_INTERPRETER",
    "ESCALATING",
    "RECONNECTING",
    "DEGRADED",
    "COMPLETED",
    "CANCELLED",
    "FAILED",
    "EXPIRED",
  ],
  ACTIVE: [
    "AWAITING_INTERPRETER",
    "ESCALATING",
    "RECONNECTING",
    "DEGRADED",
    "COMPLETED",
    "CANCELLED",
    "FAILED",
    "EXPIRED",
  ],
  AWAITING_INTERPRETER: [
    "CONNECTING",
    "ACTIVE",
    "ESCALATING",
    "RECONNECTING",
    "DEGRADED",
    "COMPLETED",
    "CANCELLED",
    "FAILED",
    "EXPIRED",
  ],
  ESCALATING: [
    "AWAITING_INTERPRETER",
    "CONNECTING",
    "ACTIVE",
    "DEGRADED",
    "COMPLETED",
    "CANCELLED",
    "FAILED",
    "EXPIRED",
  ],
  RECONNECTING: [
    "ACTIVE",
    "AWAITING_INTERPRETER",
    "ESCALATING",
    "DEGRADED",
    "COMPLETED",
    "CANCELLED",
    "FAILED",
    "EXPIRED",
  ],
  DEGRADED: [
    "CONNECTING",
    "ACTIVE",
    "AWAITING_INTERPRETER",
    "ESCALATING",
    "RECONNECTING",
    "COMPLETED",
    "CANCELLED",
    "FAILED",
    "EXPIRED",
  ],
  COMPLETED: [],
  CANCELLED: [],
  FAILED: [],
  EXPIRED: [],
};

export function isAslTerminalState(state: AslSessionState): boolean {
  return (ASL_TERMINAL_STATES as readonly string[]).includes(state);
}

export function canTransitionAslSession(from: AslSessionState, to: AslSessionState): boolean {
  if (from === to) return true;
  return ASL_SESSION_TRANSITIONS[from]?.includes(to) ?? false;
}

export const ASL_AUTOMATED_PROVIDERS = ["sign_speak", "nex_cort_asl"] as const;
export type AslAutomatedProviderId = (typeof ASL_AUTOMATED_PROVIDERS)[number];

export const ASL_HUMAN_VRI_PROVIDERS = ["sorenson"] as const;
export type AslHumanVriProviderId = (typeof ASL_HUMAN_VRI_PROVIDERS)[number];

export const ASL_ALL_PROVIDER_IDS = [
  ...ASL_AUTOMATED_PROVIDERS,
  ...ASL_HUMAN_VRI_PROVIDERS,
] as const;
export type AslProviderId = (typeof ASL_ALL_PROVIDER_IDS)[number];

export const ASL_SORENSON_INTEGRATION_MODES = [
  "NOT_CONFIGURED",
  "APPROVED_MANUAL_HANDOFF",
  "EMBEDDED_API",
] as const;
export type SorensonIntegrationMode = (typeof ASL_SORENSON_INTEGRATION_MODES)[number];

export const ASL_SIGN_SPEAK_API_GENERATIONS = [
  "v1_bearer",
  "legacy_x_api_key",
] as const;
export type SignSpeakApiGeneration = (typeof ASL_SIGN_SPEAK_API_GENERATIONS)[number];

export const ASL_PROVIDER_CONNECTION_STATES = [
  "DISCONNECTED",
  "INITIALIZING",
  "CONNECTED",
  "RECONNECTING",
  "CIRCUIT_OPEN",
  "DEGRADED",
  "FAILED",
] as const;
export type AslProviderConnectionState = (typeof ASL_PROVIDER_CONNECTION_STATES)[number];

export const ASL_INTERPRETER_CONNECTION_STATES = [
  "NONE",
  "NOT_CONFIGURED",
  "REQUESTED",
  "AWAITING_ACCEPTANCE",
  "MANUAL_HANDOFF_READY",
  "CONNECTING",
  "CONNECTED",
  "RECONNECTING",
  "UNAVAILABLE",
  "CANCELLED",
  "ENDED",
] as const;
export type AslInterpreterConnectionState = (typeof ASL_INTERPRETER_CONNECTION_STATES)[number];

export const ASL_PRODUCT_SURFACES = [
  "psap_cad",
  "iq_vision",
  "ivorie",
  "field",
  "campus",
  "k12",
  "venue",
  "transit",
  "hospital",
  "rc_translate",
] as const;
export type AslProductSurface = (typeof ASL_PRODUCT_SURFACES)[number];

export const ASL_EMERGENCY_CLASSIFICATIONS = [
  "emergency",
  "urgent_ambiguous",
  "non_emergency",
] as const;
export type AslEmergencyClassification = (typeof ASL_EMERGENCY_CLASSIFICATIONS)[number];

export const ASL_SESSION_MODES = [
  "automated_only",
  "human_vri_only",
  "hybrid_with_escalation",
  "accessible_text_fallback",
] as const;
export type AslSessionMode = (typeof ASL_SESSION_MODES)[number];

export const ASL_CIRCUIT_STATES = ["CLOSED", "OPEN", "HALF_OPEN"] as const;
export type AslCircuitState = (typeof ASL_CIRCUIT_STATES)[number];

export interface AslAutomatedCapabilities {
  sl2t: boolean;
  t2sl: boolean;
  videoToText: boolean;
  videoToSpeech: boolean;
  textToAvatar: boolean;
  speechToAvatar: boolean;
  streamingWebSocket: boolean;
  webrtc: boolean;
  asyncBatch: boolean;
  confidenceAndTimestamps: boolean;
}

export interface AslHumanVriCapabilities {
  onDemandInterpreters: boolean;
  liveVideoRemoteInterpreting: boolean;
  threePartyVideo: boolean;
  interpreterInvitations: boolean;
  sessionEscalation: boolean;
  specializedInterpreting: boolean;
  agencyOwnedContracts: boolean;
}

export interface AslTenantPolicy {
  agencyId: string;
  /** Master fail-closed switch — must be explicitly approved per tenant. */
  aslEnabled: boolean;
  /** Non-emergency automated ASL (Sign-Speak). Requires documented legal/accessibility approval. */
  automatedAslEnabled: boolean;
  /** Emergency automated ASL — fail-closed false by default. */
  automatedEmergencyAslEnabled: boolean;
  /** AI avatar in emergency contacts — fail-closed false by default. */
  emergencyAvatarEnabled: boolean;
  /** Human VRI (Sorenson) enabled only for contracted and approved tenants. */
  humanVriEnabled: boolean;
  /** Human escalation must remain accessible throughout automated sessions. */
  humanEscalationAlwaysAvailable: boolean;
  /** Model-training data sharing disabled by default. */
  modelTrainingDataSharingEnabled: boolean;
  /** Explicit approval required before any synthesized speech enters call/radio audio. */
  allowSpeechPlaybackInjectionIntoCallAudio: boolean;
  /** Require guardian/minor consent workflow for K-12 or minor participants. */
  requireMinorConsent: boolean;
  /** Minimized media retention window in hours (default 24h, configurable per contract). */
  mediaRetentionHours: number;
  /** Minimum confidence score (0..1) below which segments are flagged for human review. */
  minConfidenceThreshold: number;
  /** Per-month tenant usage minute soft/hard ceiling for cost alerting. */
  monthlyTranslationMinutesLimit: number;
  monthlyInterpreterMinutesLimit: number;
  monthlyCostAlertThresholdUsd: number;
  /** Reference ID/URL for documented non-emergency legal/ADA compliance approval. */
  nonEmergencyApprovalRef?: string;
  /** Reference ID for agency-owned Sorenson contract. */
  sorensonContractId?: string;
  /** Approval status tracking for admin governance. */
  automatedApprovalStatus: "NOT_APPROVED" | "PENDING_LEGAL_REVIEW" | "APPROVED" | "SUSPENDED";
  updatedAt: string;
  updatedBy: string;
}

export interface AslTenantProviderConfig {
  agencyId: string;
  signSpeakEnabled: boolean;
  signSpeakApiGeneration: SignSpeakApiGeneration;
  /** Secrets Manager ARN only — never store or return plaintext keys. */
  signSpeakV1SecretArn?: string;
  signSpeakLegacySecretArn?: string;
  signSpeakEndpointOverride?: string;
  signSpeakEntitlementVerified: boolean;
  signSpeakDataRetentionMode: "zero_retention" | "minimized_contractual";

  sorensonEnabled: boolean;
  sorensonMode: SorensonIntegrationMode;
  sorensonSecretArn?: string;
  sorensonApprovedHandoffUrl?: string;
  sorensonWebhookSecretArn?: string;
  sorensonDocsApproved: boolean;
  sorensonContractTestsPassed: boolean;

  /** Future internal provider toggle — always disabled/stubbed in this release. */
  nexCortAslEnabled: boolean;
  updatedAt: string;
  updatedBy: string;
}

export interface AslConsentRecord {
  consentId: string;
  sessionId: string;
  agencyId: string;
  granted: boolean;
  subjectType: "adult" | "minor_with_guardian" | "proxy_emergency_accessibility";
  consentMethod: "caller_web" | "guardian_signed" | "staff_verbal_logged" | "declined";
  disclosedAiGeneratedNotice: boolean;
  disclosedNoModelTraining: boolean;
  recordedByUserId: string;
  recordedAt: string;
  expiresAt?: string;
  notes?: string;
}

export interface AslInterpreterAssignment {
  requestId: string;
  provider: AslHumanVriProviderId;
  mode: SorensonIntegrationMode;
  connectionState: AslInterpreterConnectionState;
  urgency: "routine" | "urgent" | "emergency";
  specializedDomain?: string;
  contractId?: string;
  preserveOriginalSession: boolean;
  authorizeDataTransmission: boolean;
  vendorSessionRef?: string;
  manualHandoffUrl?: string;
  interpreterDisplayName?: string;
  requestedByUserId: string;
  requestedAt: string;
  connectedAt?: string;
  endedAt?: string;
  cancellationReason?: string;
  fallbackAlternativesShown?: string[];
  isMock: boolean;
}

export interface AslSession {
  sessionId: string;
  agencyId: string;
  surface: AslProductSurface;
  emergencyClassification: AslEmergencyClassification;
  mode: AslSessionMode;
  state: AslSessionState;
  providerConnectionState: AslProviderConnectionState;
  automatedProvider?: AslAutomatedProviderId;
  humanProvider?: AslHumanVriProviderId;
  incidentId?: string;
  callAssistSessionId?: string;
  visionSessionId?: string;
  campusCode?: string;
  venueCode?: string;
  transitCode?: string;
  hospitalId?: string;
  createdByUserId: string;
  isMinorParticipant: boolean;
  consentRequired: boolean;
  consentGranted: boolean;
  consentRecordId?: string;
  requiresActionConfirmation?: boolean;
  requiresHumanEscalationBanner?: boolean;
  escalationNotice?: string;
  publicCallerTokenId?: string;
  publicCallerUrl?: string;
  publicCallerExpiresAt?: string;
  interpreter?: AslInterpreterAssignment;
  degradedReason?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  expiresAt: string;
}

export type AslTranscriptDirection =
  | "asl_to_english"
  | "english_to_asl_avatar"
  | "speech_to_asl_avatar"
  | "asl_to_speech"
  | "text_fallback"
  | "human_interpreter_note";

export interface AslTranscriptSegment {
  segmentId: string;
  sessionId: string;
  agencyId: string;
  direction: AslTranscriptDirection;
  speakerRole: "deaf_user" | "agency_staff" | "human_interpreter" | "system";
  /** Original content preserved separately from translation. */
  originalContent: string;
  /** Translated content preserved separately. */
  translatedContent: string;
  /** Explicitly identifies AI-generated translation. */
  aiGenerated: boolean;
  /** Explicitly identifies synthesized speech output. */
  synthesizedAudioGenerated: boolean;
  provider: AslProviderId | "aws_speech_pipeline" | "accessible_text";
  providerModelVersion?: string;
  providerFeedbackId?: string;
  /** Linear confidence 0..1 when available. */
  confidence?: number;
  /** Raw vendor log-prob confidence if provided (Sign-Speak SDK). */
  rawLogConfidence?: number;
  timestampStartSec?: number;
  timestampEndSec?: number;
  lowConfidenceWarning?: boolean;
  confirmedByUser?: boolean;
  /** Hard guard — AI ASL segments must never auto-populate CAD incident facts. */
  cadVerified: boolean;
  artifactUrl?: string;
  artifactExpiresAt?: string;
  isMock: boolean;
  createdAt: string;
}

export interface AslProviderHealthStatus {
  providerId: AslProviderId | "nexcort_asl_future";
  category: "automated" | "automated_translation" | "human_vri" | "future_proprietary";
  displayName?: string;
  configured: boolean;
  enabledByPolicy?: boolean;
  mode?: string;
  circuitState: AslCircuitState;
  healthy?: boolean;
  credentialsSource: "secrets_manager" | "mock" | "unconfigured";
  capabilities?: AslAutomatedCapabilities | AslHumanVriCapabilities;
  readinessNotes: string[];
  blocker?: string;
  lastCheckedAt: string;
  avgLatencyMs?: number;
  failureRate?: number;
}

export interface AslUsagePeriodSummary {
  agencyId: string;
  period: string; // YYYY-MM
  translationSeconds: number;
  translationMinutes: number;
  interpreterSeconds: number;
  interpreterMinutes: number;
  recognitionRequests: number;
  avatarGenerationRequests: number;
  speechSynthesisRequests: number;
  interpreterRequests: number;
  escalationsCount: number;
  failedRequests: number;
  failureRate: number;
  avgLatencyMs: number;
  /** Separated estimated vs actual reconciled charges — never invent commercial prices. */
  estimatedVendorChargeUsd: number | null;
  reconciledVendorChargeUsd: number | null;
  pricingNote: string;
  costAlertTriggered: boolean;
  updatedAt: string;
}

export interface AslNormalizedError {
  code:
    | "POLICY_DISABLED"
    | "EMERGENCY_AUTOMATED_BLOCKED"
    | "EMERGENCY_AVATAR_BLOCKED"
    | "AUDIO_INJECTION_BLOCKED"
    | "CONSENT_REQUIRED"
    | "CONFIRMATION_REQUIRED"
    | "FORBIDDEN"
    | "NOT_FOUND"
    | "SESSION_NOT_FOUND"
    | "INVALID_STATE_TRANSITION"
    | "DUPLICATE_INTERPRETER_REQUEST"
    | "NO_DOWNGRADE_TO_AI"
    | "RATE_LIMITED"
    | "USAGE_LIMIT_REACHED"
    | "VENDOR_TIMEOUT"
    | "VENDOR_UNAVAILABLE"
    | "VENDOR_QUOTA_EXHAUSTED"
    | "VENDOR_NOT_CONFIGURED"
    | "VENDOR_NOT_VERIFIED"
    | "BLOCKED_BY_VENDOR"
    | "CIRCUIT_OPEN"
    | "TOKEN_EXPIRED"
    | "TOKEN_EXPIRED_OR_INVALID"
    | "INVALID_SIGNATURE"
    | "WEBHOOK_AUTH_FAILED"
    | "VALIDATION_ERROR";
  message: string;
  statusCode: number;
  provider?: AslProviderId;
  retryable: boolean;
  accessibilityAlternatives?: string[];
  details?: Record<string, unknown>;
}

export interface AslAnnouncement {
  announcementId: string;
  agencyId: string;
  surface: Extract<AslProductSurface, "campus" | "k12" | "venue" | "transit">;
  title: string;
  englishText: string;
  validationStatus: "DRAFT" | "PENDING_APPROVAL" | "APPROVED" | "REJECTED";
  approvedByUserId?: string;
  approvedAt?: string;
  avatarVideoUrl?: string;
  avatarProviderBatchId?: string;
  createdByUserId: string;
  createdAt: string;
  updatedAt?: string;
}

export interface AslPublicCallerView {
  sessionId: string;
  agencyId: string;
  state: AslSessionState;
  surface: AslProductSurface;
  emergencyClassification: AslEmergencyClassification;
  consentRequired: boolean;
  consentGranted: boolean;
  aiTranslationAvailable: boolean;
  humanEscalationAvailable: boolean;
  interpreterState: AslInterpreterConnectionState;
  interpreterManualHandoffUrl?: string;
  degradedReason?: string;
  accessibilityAlternatives: string[];
  segments: AslTranscriptSegment[];
  expiresAt: string;
}
