import { z } from "zod";

/**
 * Versioned Sign-Speak external API contracts grounded strictly in official public docs
 * and `@sign-speak/react-sdk` / GitHub `Sign-Speak-Development/sign-speak-react-sdk`.
 *
 * CRITICAL: Sign-Speak exposes TWO distinct API generations:
 * 1) v1 REST (`/v1/sign/translations`) using `Authorization: Bearer <API_KEY>`
 * 2) Legacy / React-SDK REST (`/recognize-sign`, `/produce-sign`, etc.) using `X-api-key: <API_KEY>`
 * Do not conflate credentials, auth headers, or request schemas between them.
 */

export const SIGN_SPEAK_DEFAULT_BASE_URL = "https://api.sign-speak.com" as const;
export const SIGN_SPEAK_STREAM_WS_URL = "wss://api.sign-speak.com/stream-recognize-sign" as const;
export const SIGN_SPEAK_WEBRTC_WS_URL = "wss://api.sign-speak.com/webrtc-socket" as const;

// ── Generation 1: Public Developer v1 REST (Authorization: Bearer) ─────────────

export const signSpeakV1TranslationRequestSchema = z.object({
  model: z.string().min(1).default("slr-4-md"),
  input: z.object({
    url: z.string().url(),
  }),
  sign_language: z.literal("ase").default("ase"),
  language: z.literal("en").default("en"),
});
export type SignSpeakV1TranslationRequest = z.infer<typeof signSpeakV1TranslationRequestSchema>;

export const signSpeakV1TranslationResponseSchema = z
  .object({
    id: z.string().min(1).optional(),
    translation_id: z.string().min(1).optional(),
    status: z.string().optional(),
    text: z.string().optional(),
    translation: z.string().optional(),
    segments: z
      .array(
        z.object({
          text: z.string().optional(),
          prediction: z.string().optional(),
          start: z.number().optional(),
          end: z.number().optional(),
          timestamp_start_sec: z.number().optional(),
          timestamp_end_sec: z.number().optional(),
          confidence: z.number().optional(),
        }),
      )
      .optional(),
    confidence: z.number().optional(),
  })
  .passthrough();
export type SignSpeakV1TranslationResponse = z.infer<typeof signSpeakV1TranslationResponseSchema>;

// ── Generation 2: Theneo / SDK REST (X-api-key) ────────────────────────────────

export const signSpeakLegacyRecognizeSignRequestSchema = z.object({
  payload: z.string().min(1),
  single_recognition_mode: z.boolean().default(true),
  request_class: z.enum(["BLOCKING", "BATCH"]).default("BLOCKING"),
  model_version: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  hint: z.string().max(500).optional(),
});
export type SignSpeakLegacyRecognizeSignRequest = z.infer<
  typeof signSpeakLegacyRecognizeSignRequestSchema
>;

export const signSpeakLegacyPredictionSegmentSchema = z.object({
  feedback_id: z.string().optional(),
  timestamp_start_sec: z.number().nonnegative(),
  timestamp_end_sec: z.number().nonnegative(),
  finished: z.boolean().optional(),
  prediction: z.string(),
  /** SDK returns natural log probability (`Math.exp(confidence)` gives 0..1 probability). */
  confidence: z.number(),
});

export const signSpeakLegacyRecognizeBlockingResponseSchema = z.object({
  feedback_id: z.string().optional(),
  prediction: z.array(signSpeakLegacyPredictionSegmentSchema),
});

export const signSpeakLegacyBatchAcceptedResponseSchema = z.object({
  batch_id: z.string().min(1),
});

export const signSpeakLegacyRecognizeResponseSchema = z.union([
  signSpeakLegacyRecognizeBlockingResponseSchema,
  signSpeakLegacyBatchAcceptedResponseSchema,
]);

export const signSpeakTimestampedWordSchema = z.object({
  word: z.string().min(1),
  start_time: z.number().nonnegative(),
  end_time: z.number().nonnegative(),
});

export const signSpeakLegacyProduceSignRequestSchema = z
  .object({
    english: z.string().min(1).max(4000).optional(),
    timestamped_english: z.array(signSpeakTimestampedWordSchema).optional(),
    request_class: z.enum(["BLOCKING", "BATCH"]).default("BLOCKING"),
    identity: z.enum(["MALE", "FEMALE"]).optional(),
    model: z.enum(["MALE", "FEMALE"]).optional(),
    model_version: z.string().min(1).optional(),
    resolution: z.number().int().positive().optional(),
  })
  .refine(
    (v) => Boolean(v.english && v.english.trim().length > 0) || Boolean(v.timestamped_english?.length),
    { message: "Either english or timestamped_english is required for Sign-Speak /produce-sign" },
  );
export type SignSpeakLegacyProduceSignRequest = z.infer<
  typeof signSpeakLegacyProduceSignRequestSchema
>;

export const signSpeakLegacyRecognizeSpeechRequestSchema = z.object({
  payload: z.string().min(1),
  single_recognition_mode: z.boolean().default(true),
  request_class: z.enum(["BLOCKING", "BATCH"]).default("BLOCKING"),
  model: z.string().default("MAIN"),
  hint: z.string().max(500).optional(),
});

export const signSpeakLegacyProduceSpeechRequestSchema = z
  .object({
    english: z.string().min(1).max(4000).optional(),
    timestamped_english: z.array(signSpeakTimestampedWordSchema).optional(),
    request_class: z.enum(["BLOCKING", "BATCH"]).default("BLOCKING"),
    model: z.enum(["MALE", "FEMALE"]).default("MALE"),
  })
  .refine(
    (v) => Boolean(v.english && v.english.trim().length > 0) || Boolean(v.timestamped_english?.length),
    { message: "Either english or timestamped_english is required for Sign-Speak /produce-speech" },
  );

// ── Streaming WebSocket & WebRTC verified contracts ───────────────────────────

export const signSpeakStreamStartEnvelopeSchema = z.object({
  api_key: z.string().min(1),
  model: z.string().min(1).default("SLR.4.1"),
  single_recognition_mode: z.boolean().default(false),
  slice_length: z.number().int().positive().default(12),
});

export const signSpeakWebRtcStartRoomSchema = z.object({
  request_type: z.literal("START_ROOM"),
  use_avatar: z.boolean(),
  use_slr: z.boolean(),
  use_ssstt: z.boolean().optional(),
  use_hotsign: z.boolean().optional(),
  use_hotsign_autotrigger: z.boolean().optional(),
  slr_model: z.string().optional(),
  slr_model_interim: z.string().optional(),
  avatar_model: z.string().optional(),
});

/**
 * Convert Sign-Speak SDK natural log probability (<= 0) into 0..1 linear confidence,
 * or clamp already-linear values into [0, 1].
 */
export function normalizeSignSpeakConfidence(raw: number | undefined): {
  linear: number | undefined;
  rawLog?: number;
} {
  if (raw === undefined || !Number.isFinite(raw)) {
    return { linear: undefined };
  }
  if (raw <= 0) {
    const linear = Math.max(0, Math.min(1, Math.exp(raw)));
    return { linear: Number(linear.toFixed(4)), rawLog: raw };
  }
  if (raw <= 1) {
    return { linear: Number(raw.toFixed(4)) };
  }
  return { linear: Number(Math.max(0, Math.min(1, raw / 100)).toFixed(4)) };
}
