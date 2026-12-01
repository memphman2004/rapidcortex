import type {
  AslAutomatedCapabilities,
  AslTenantProviderConfig,
  GenerateAslAvatarInput,
  RecognizeAslInput,
} from "rapid-cortex-shared";
import type {
  AutomatedAslTranslationProvider,
  AutomatedAvatarResult,
  AutomatedRecognitionResult,
  AutomatedStreamMediationResult,
} from "./interfaces.js";

/**
 * Future extension point for proprietary NexCort ASL inference models hosted in AWS.
 * Intentionally unimplemented in this release (Sign-Speak + Sorenson VRI only).
 */
export class NexCortAslProviderStub implements AutomatedAslTranslationProvider {
  readonly providerId = "nex_cort_asl" as const;
  readonly displayName = "NexCort ASL Models (Future Extension Point)";
  readonly capabilities: AslAutomatedCapabilities = {
    sl2t: false,
    t2sl: false,
    videoToText: false,
    videoToSpeech: false,
    textToAvatar: false,
    speechToAvatar: false,
    streamingWebSocket: false,
    webrtc: false,
    asyncBatch: false,
    confidenceAndTimestamps: false,
  };

  async isConfigured(_config: AslTenantProviderConfig) {
    return {
      configured: false,
      credentialsSource: "unconfigured" as const,
      notes: ["Reserved future internal AWS-hosted ASL provider adapter."],
      blocker: "Future extension point — not scheduled in current vendor release.",
    };
  }

  async recognizeSign(_params: {
    agencyId: string;
    sessionId: string;
    config: AslTenantProviderConfig;
    input: RecognizeAslInput;
  }): Promise<AutomatedRecognitionResult> {
    throw new Error("NOT_IMPLEMENTED: NexCortAslProviderStub");
  }

  async pollRecognitionBatch(): Promise<AutomatedRecognitionResult> {
    throw new Error("NOT_IMPLEMENTED: NexCortAslProviderStub");
  }

  async produceSignAvatar(_params: {
    agencyId: string;
    sessionId: string;
    config: AslTenantProviderConfig;
    input: GenerateAslAvatarInput;
  }): Promise<AutomatedAvatarResult> {
    throw new Error("NOT_IMPLEMENTED: NexCortAslProviderStub");
  }

  async pollAvatarBatch(): Promise<AutomatedAvatarResult> {
    throw new Error("NOT_IMPLEMENTED: NexCortAslProviderStub");
  }

  async prepareStreamingSession(): Promise<AutomatedStreamMediationResult> {
    throw new Error("NOT_IMPLEMENTED: NexCortAslProviderStub");
  }
}
