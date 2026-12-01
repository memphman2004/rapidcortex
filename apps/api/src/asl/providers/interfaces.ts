import type {
  AslAutomatedCapabilities,
  AslAutomatedProviderId,
  AslHumanVriCapabilities,
  AslHumanVriProviderId,
  AslInterpreterAssignment,
  AslSorensonWebhookInput,
  AslTenantPolicy,
  AslTenantProviderConfig,
  GenerateAslAvatarInput,
  RecognizeAslInput,
  RequestInterpreterInput,
} from "rapid-cortex-shared";

export interface AutomatedRecognitionResult {
  providerId: AslAutomatedProviderId;
  apiGeneration: "v1_bearer" | "legacy_x_api_key" | "mock";
  status: "completed" | "batch_pending";
  batchId?: string;
  feedbackId?: string;
  modelVersion?: string;
  englishText: string;
  confidence?: number;
  rawLogConfidence?: number;
  timestampStartSec?: number;
  timestampEndSec?: number;
  latencyMs: number;
  isMock: boolean;
}

export interface AutomatedAvatarResult {
  providerId: AslAutomatedProviderId;
  apiGeneration: "v1_bearer" | "legacy_x_api_key" | "mock";
  status: "completed" | "batch_pending";
  batchId?: string;
  modelVersion?: string;
  videoUrl?: string;
  contentType?: string;
  videoBase64Preview?: string;
  latencyMs: number;
  isMock: boolean;
}

export interface AutomatedSpeechRecognitionResult {
  englishText: string;
  confidence?: number;
  latencyMs: number;
  isMock: boolean;
}

export interface AutomatedSpeechSynthesisResult {
  audioUrl?: string;
  contentType: string;
  durationMs: number;
  latencyMs: number;
  isMock: boolean;
}

export interface AutomatedStreamMediationResult {
  transport: "websocket" | "webrtc";
  gatewayMediated: true;
  sessionHandle: string;
  vendorEndpointHint: string;
  signalingNote: string;
  iceServers?: Array<{ urls: string[] }>;
  isMock: boolean;
}

export interface AutomatedAslTranslationProvider {
  readonly providerId: AslAutomatedProviderId;
  readonly displayName: string;
  readonly capabilities: AslAutomatedCapabilities;

  isConfigured(config: AslTenantProviderConfig): Promise<{
    configured: boolean;
    credentialsSource: "secrets_manager" | "mock" | "unconfigured";
    notes: string[];
    blocker?: string;
  }>;

  recognizeSign(params: {
    agencyId: string;
    sessionId: string;
    config: AslTenantProviderConfig;
    input: RecognizeAslInput;
  }): Promise<AutomatedRecognitionResult>;

  pollRecognitionBatch(params: {
    agencyId: string;
    sessionId: string;
    config: AslTenantProviderConfig;
    batchId: string;
  }): Promise<AutomatedRecognitionResult>;

  produceSignAvatar(params: {
    agencyId: string;
    sessionId: string;
    config: AslTenantProviderConfig;
    input: GenerateAslAvatarInput;
  }): Promise<AutomatedAvatarResult>;

  pollAvatarBatch(params: {
    agencyId: string;
    sessionId: string;
    config: AslTenantProviderConfig;
    batchId: string;
  }): Promise<AutomatedAvatarResult>;

  deleteAvatarArtifact?(params: {
    config: AslTenantProviderConfig;
    artifactId: string;
  }): Promise<void>;

  recognizeSpeech?(params: {
    config: AslTenantProviderConfig;
    audioBase64: string;
    hint?: string;
  }): Promise<AutomatedSpeechRecognitionResult>;

  produceSpeech?(params: {
    config: AslTenantProviderConfig;
    text: string;
    identity: "MALE" | "FEMALE";
  }): Promise<AutomatedSpeechSynthesisResult>;

  prepareStreamingSession(params: {
    agencyId: string;
    sessionId: string;
    config: AslTenantProviderConfig;
    transport: "websocket" | "webrtc";
  }): Promise<AutomatedStreamMediationResult>;
}

export interface HumanVriProviderStatus {
  providerId: AslHumanVriProviderId;
  displayName: string;
  configured: boolean;
  mode: AslTenantProviderConfig["sorensonMode"];
  credentialsSource: "secrets_manager" | "mock" | "unconfigured";
  capabilities: AslHumanVriCapabilities;
  readinessNotes: string[];
  blocker?: string;
}

export interface HumanVriInterpretationProvider {
  readonly providerId: AslHumanVriProviderId;
  readonly displayName: string;
  readonly capabilities: AslHumanVriCapabilities;

  /** 1. Check provider configuration */
  checkConfiguration(
    policy: AslTenantPolicy,
    config: AslTenantProviderConfig,
  ): Promise<HumanVriProviderStatus>;

  /** 2. Request interpreter */
  requestInterpreter(params: {
    agencyId: string;
    sessionId: string;
    requestedByUserId: string;
    policy: AslTenantPolicy;
    config: AslTenantProviderConfig;
    input: RequestInterpreterInput;
  }): Promise<AslInterpreterAssignment>;

  /** 3. Retrieve session status */
  retrieveSessionStatus(params: {
    agencyId: string;
    sessionId: string;
    assignment: AslInterpreterAssignment;
    config: AslTenantProviderConfig;
  }): Promise<AslInterpreterAssignment>;

  /** 4. Connect interpreter */
  connectInterpreter(params: {
    agencyId: string;
    sessionId: string;
    assignment: AslInterpreterAssignment;
    config: AslTenantProviderConfig;
  }): Promise<AslInterpreterAssignment>;

  /** 5. Cancel interpreter request */
  cancelInterpreterRequest(params: {
    agencyId: string;
    sessionId: string;
    assignment: AslInterpreterAssignment;
    reason?: string;
    config: AslTenantProviderConfig;
  }): Promise<AslInterpreterAssignment>;

  /** 6. End interpretation session */
  endInterpretationSession(params: {
    agencyId: string;
    sessionId: string;
    assignment: AslInterpreterAssignment;
    reason?: string;
    config: AslTenantProviderConfig;
  }): Promise<AslInterpreterAssignment>;

  /** 7. Process authenticated provider events */
  processAuthenticatedEvent(params: {
    rawBody: string;
    signatureHeader?: string;
    timestampHeader?: string;
    config: AslTenantProviderConfig;
    parsedEvent: AslSorensonWebhookInput;
  }): Promise<{ verified: boolean; reason?: string; event: AslSorensonWebhookInput }>;

  /** 8. Retrieve authorized usage information */
  retrieveAuthorizedUsage(params: {
    agencyId: string;
    period: string;
    config: AslTenantProviderConfig;
  }): Promise<{
    available: boolean;
    reconciledMinutes: number | null;
    reconciledChargeUsd: number | null;
    note: string;
  }>;
}
