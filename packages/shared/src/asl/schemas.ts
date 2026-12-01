import { z } from "zod";
import {
  ASL_EMERGENCY_CLASSIFICATIONS,
  ASL_PRODUCT_SURFACES,
  ASL_SESSION_MODES,
  ASL_SIGN_SPEAK_API_GENERATIONS,
  ASL_SORENSON_INTEGRATION_MODES,
} from "./types.js";

const trimmedId = z.string().trim().min(1).max(128);

export const createAslSessionSchema = z
  .object({
    agencyId: trimmedId.optional(),
    surface: z.enum(ASL_PRODUCT_SURFACES).default("psap_cad"),
    emergencyClassification: z.enum(ASL_EMERGENCY_CLASSIFICATIONS).default("non_emergency"),
    mode: z.enum(ASL_SESSION_MODES).default("hybrid_with_escalation"),
    incidentId: trimmedId.optional(),
    callAssistSessionId: trimmedId.optional(),
    visionSessionId: trimmedId.optional(),
    campusCode: z.string().trim().min(1).max(64).optional(),
    venueCode: z.string().trim().min(1).max(64).optional(),
    transitCode: z.string().trim().min(1).max(64).optional(),
    hospitalId: z.string().trim().min(1).max(64).optional(),
    isMinorParticipant: z.boolean().default(false),
    issuePublicCallerLink: z.boolean().default(true),
    publicCallerTtlMinutes: z.number().int().min(5).max(180).default(30),
    /** Non-emergency service confirmations (Ivorie/Campus/Venue) require user confirmation. */
    requiresActionConfirmation: z.boolean().default(true),
  })
  .strict();
export type CreateAslSessionInput = z.infer<typeof createAslSessionSchema>;

export const aslConsentBodySchema = z
  .object({
    granted: z.boolean(),
    subjectType: z
      .enum(["adult", "minor_with_guardian", "proxy_emergency_accessibility"])
      .default("adult"),
    consentMethod: z
      .enum(["caller_web", "guardian_signed", "staff_verbal_logged", "declined"])
      .default("caller_web"),
    disclosedAiGeneratedNotice: z.boolean().default(true),
    disclosedNoModelTraining: z.boolean().default(true),
    notes: z.string().max(1000).optional(),
  })
  .strict();
export type AslConsentBody = z.infer<typeof aslConsentBodySchema>;

export const recognizeAslSchema = z
  .object({
    videoUrl: z.string().url().max(2048).optional(),
    videoBase64: z.string().min(4).max(15_000_000).optional(),
    signLanguage: z.literal("ase").default("ase"),
    language: z.literal("en").default("en"),
    requestClass: z.enum(["BLOCKING", "BATCH"]).default("BLOCKING"),
    modelVersion: z.string().trim().min(1).max(64).optional(),
    singleRecognitionMode: z.boolean().default(true),
    hint: z.string().max(500).optional(),
    batchId: z.string().trim().min(1).max(128).optional(),
    durationSeconds: z.number().nonnegative().max(3600).optional(),
  })
  .refine(
    (v) => Boolean(v.videoUrl || v.videoBase64 || v.batchId),
    { message: "videoUrl, videoBase64, or batchId is required" },
  );
export type RecognizeAslInput = z.infer<typeof recognizeAslSchema>;

export const generateAslAvatarSchema = z
  .object({
    text: z.string().trim().min(1).max(4000).optional(),
    timestampedEnglish: z
      .array(
        z.object({
          word: z.string().min(1),
          start_time: z.number().nonnegative(),
          end_time: z.number().nonnegative(),
        }),
      )
      .optional(),
    requestClass: z.enum(["BLOCKING", "BATCH"]).default("BLOCKING"),
    identity: z.enum(["MALE", "FEMALE"]).default("FEMALE"),
    modelVersion: z.string().trim().min(1).max(64).optional(),
    resolution: z.number().int().min(240).max(1080).optional(),
    batchId: z.string().trim().min(1).max(128).optional(),
    /** Explicit confirmation for consequential service announcements/actions. */
    userConfirmedAction: z.boolean().default(false),
  })
  .refine(
    (v) => Boolean(v.text || (v.timestampedEnglish && v.timestampedEnglish.length > 0) || v.batchId),
    { message: "text, timestampedEnglish, or batchId is required" },
  );
export type GenerateAslAvatarInput = z.infer<typeof generateAslAvatarSchema>;

export const speechAslPipelineSchema = z
  .object({
    mode: z.enum(["asl_to_speech", "speech_to_asl"]),
    videoUrl: z.string().url().max(2048).optional(),
    videoBase64: z.string().min(4).max(15_000_000).optional(),
    audioBase64: z.string().min(4).max(15_000_000).optional(),
    spokenEnglishText: z.string().trim().min(1).max(4000).optional(),
    /** Explicitly gated — never inject audio into 911/call channels without verified approval. */
    approveAudioInjection: z.boolean().default(false),
    identity: z.enum(["MALE", "FEMALE"]).default("FEMALE"),
    voiceEngine: z.enum(["aws_polly", "sign_speak"]).default("aws_polly"),
    sttEngine: z.enum(["aws_transcribe", "sign_speak"]).default("aws_transcribe"),
  })
  .refine(
    (v) =>
      v.mode === "asl_to_speech"
        ? Boolean(v.videoUrl || v.videoBase64)
        : Boolean(v.audioBase64 || v.spokenEnglishText),
    {
      message:
        "asl_to_speech requires videoUrl or videoBase64; speech_to_asl requires audioBase64 or spokenEnglishText",
    },
  );
export type SpeechAslPipelineInput = z.infer<typeof speechAslPipelineSchema>;

export const aslStreamControlSchema = z
  .object({
    action: z.enum(["init", "start", "stop", "ice_candidate", "heartbeat", "render_avatar"]),
    transport: z.enum(["websocket", "webrtc"]).default("websocket"),
    sdpOffer: z.string().max(64_000).optional(),
    candidateJson: z.string().max(4096).optional(),
    messageText: z.string().max(2000).optional(),
    useAvatar: z.boolean().default(false),
    useSlr: z.boolean().default(true),
  })
  .strict();
export type AslStreamControlInput = z.infer<typeof aslStreamControlSchema>;

export const requestInterpreterSchema = z
  .object({
    provider: z.literal("sorenson").default("sorenson"),
    urgency: z.enum(["routine", "urgent", "emergency"]).default("urgent"),
    specializedDomain: z.string().trim().max(120).optional(),
    contractId: z.string().trim().max(128).optional(),
    preserveOriginalSession: z.boolean().default(true),
    /** Never transmit video/transcripts/incident PII to Sorenson without explicit authorization. */
    authorizeDataTransmission: z.boolean().default(false),
    action: z.enum(["request", "connect", "cancel", "end", "reconnect"]).default("request"),
    reason: z.string().trim().max(500).optional(),
  })
  .strict();
export type RequestInterpreterInput = z.infer<typeof requestInterpreterSchema>;

export const escalateAslSessionSchema = z
  .object({
    reason: z.string().trim().min(3).max(500),
    urgency: z.enum(["urgent", "emergency"]).default("emergency"),
    preserveOriginalSession: z.boolean().default(true),
    authorizeInterpreterDataShare: z.boolean().default(false),
    notes: z.string().trim().max(2000).optional(),
  })
  .strict();
export type EscalateAslSessionInput = z.infer<typeof escalateAslSessionSchema>;

export const aslTextFallbackSchema = z
  .object({
    speaker: z.enum(["deaf_user", "agency_staff", "human_interpreter"]),
    text: z.string().trim().min(1).max(4000),
    confirmedByUser: z.boolean().default(true),
  })
  .strict();
export type AslTextFallbackInput = z.infer<typeof aslTextFallbackSchema>;

export const aslPolicyUpdateSchema = z
  .object({
    agencyId: trimmedId.optional(),
    aslEnabled: z.boolean().optional(),
    automatedAslEnabled: z.boolean().optional(),
    automatedEmergencyAslEnabled: z.boolean().optional(),
    emergencyAvatarEnabled: z.boolean().optional(),
    humanVriEnabled: z.boolean().optional(),
    humanEscalationAlwaysAvailable: z.boolean().optional(),
    modelTrainingDataSharingEnabled: z.boolean().optional(),
    allowSpeechPlaybackInjectionIntoCallAudio: z.boolean().optional(),
    requireMinorConsent: z.boolean().optional(),
    mediaRetentionHours: z.number().int().min(1).max(8760).optional(),
    minConfidenceThreshold: z.number().min(0.3).max(0.99).optional(),
    monthlyTranslationMinutesLimit: z.number().int().min(0).max(1_000_000).optional(),
    monthlyInterpreterMinutesLimit: z.number().int().min(0).max(1_000_000).optional(),
    monthlyCostAlertThresholdUsd: z.number().nonnegative().max(1_000_000).optional(),
    nonEmergencyApprovalRef: z.string().trim().max(256).optional(),
    sorensonContractId: z.string().trim().max(128).optional(),
    automatedApprovalStatus: z
      .enum(["NOT_APPROVED", "PENDING_LEGAL_REVIEW", "APPROVED", "SUSPENDED"])
      .optional(),
  })
  .strict();
export type AslPolicyUpdateInput = z.infer<typeof aslPolicyUpdateSchema>;

const secretArnOrEmptySchema = z
  .string()
  .trim()
  .max(512)
  .refine(
    (val) =>
      val === "" ||
      /^arn:aws:secretsmanager:[a-z0-9-]+:\d{12}:secret:[A-Za-z0-9/_+=.@-]+$/.test(val),
    { message: "Credential reference must be a valid AWS Secrets Manager ARN (never plaintext secrets)." },
  );

const sorensonUrlSchema = z
  .string()
  .trim()
  .url()
  .max(512)
  .refine((u) => /^https:\/\/([a-z0-9-]+\.)*sorenson\.com(\/|$)/i.test(u), {
    message: "Manual handoff URL must use an official https://*.sorenson.com domain.",
  });

export const aslProviderConfigPatchSchema = z
  .object({
    agencyId: trimmedId.optional(),
    signSpeakEnabled: z.boolean().optional(),
    signSpeakApiGeneration: z.enum(ASL_SIGN_SPEAK_API_GENERATIONS).optional(),
    signSpeakV1SecretArn: secretArnOrEmptySchema.optional(),
    signSpeakLegacySecretArn: secretArnOrEmptySchema.optional(),
    signSpeakEndpointOverride: z.string().trim().url().max(256).optional(),
    signSpeakEntitlementVerified: z.boolean().optional(),
    signSpeakDataRetentionMode: z.enum(["zero_retention", "minimized_contractual"]).optional(),
    sorensonEnabled: z.boolean().optional(),
    sorensonMode: z.enum(ASL_SORENSON_INTEGRATION_MODES).optional(),
    sorensonSecretArn: secretArnOrEmptySchema.optional(),
    sorensonApprovedHandoffUrl: sorensonUrlSchema.optional(),
    sorensonWebhookSecretArn: secretArnOrEmptySchema.optional(),
    sorensonDocsApproved: z.boolean().optional(),
    sorensonContractTestsPassed: z.boolean().optional(),
  })
  .strict();
export type AslProviderConfigPatchInput = z.infer<typeof aslProviderConfigPatchSchema>;

export const aslSorensonWebhookSchema = z
  .object({
    eventId: z.string().trim().min(1).max(128),
    eventType: z.enum([
      "interpreter.assigned",
      "interpreter.connected",
      "interpreter.disconnected",
      "interpreter.reconnected",
      "session.ended",
      "session.unavailable",
    ]),
    agencyId: trimmedId,
    sessionId: trimmedId,
    vendorSessionRef: z.string().trim().max(128).optional(),
    interpreterDisplayName: z.string().trim().max(120).optional(),
    occurredAt: z.string().datetime(),
    billedMinutes: z.number().nonnegative().optional(),
  })
  .strict();
export type AslSorensonWebhookInput = z.infer<typeof aslSorensonWebhookSchema>;

export const aslPublicCallerActionSchema = z
  .object({
    action: z.enum(["consent", "text_message", "recognize_clip", "request_interpreter"]),
    consent: aslConsentBodySchema.optional(),
    text: z.string().trim().min(1).max(2000).optional(),
    videoBase64: z.string().min(4).max(10_000_000).optional(),
    urgency: z.enum(["routine", "urgent", "emergency"]).optional(),
  })
  .strict();
export type AslPublicCallerActionInput = z.infer<typeof aslPublicCallerActionSchema>;

export const aslUsageQuerySchema = z.object({
  agencyId: trimmedId.optional(),
  period: z.string().regex(/^\d{4}-\d{2}$/).optional(),
});

export const aslAnnouncementCreateSchema = z
  .object({
    agencyId: trimmedId.optional(),
    surface: z.enum(["campus", "k12", "venue", "transit"]),
    title: z.string().trim().min(2).max(200),
    englishText: z.string().trim().min(5).max(4000),
    submitForValidation: z.boolean().default(true),
  })
  .strict();

export const aslAnnouncementApproveSchema = z
  .object({
    agencyId: trimmedId.optional(),
    approved: z.boolean(),
    generateAvatar: z.boolean().default(false),
    notes: z.string().max(1000).optional(),
  })
  .strict();
