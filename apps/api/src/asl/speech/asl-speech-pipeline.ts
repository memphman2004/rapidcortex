import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { AslSession, AslTenantPolicy } from "rapid-cortex-shared";
import { env } from "../../lib/env.js";
import { makeId } from "../../lib/ids.js";
import { logAslEvent } from "../audit-redactor.js";

const s3 = new S3Client({ region: env.region });

export interface SynthesizedSpeechOutput {
  audioUrl?: string;
  s3Key?: string;
  contentType: string;
  durationMs: number;
  engine: "aws_polly" | "mock";
  aiSynthesizedSpeechNotice: string;
  isMock: boolean;
}

export interface SpeechTranscriptionOutput {
  englishText: string;
  confidence: number;
  engine: "aws_transcribe" | "mock";
  isMock: boolean;
}

/**
 * Reuses existing AWS Transcribe + AWS Polly + short-lived S3 presigned media pattern
 * from `apps/api/src/translate/pipeline.ts`, adding strict ASL governance controls:
 * - Short-lived S3 URLs (300s) and ephemeral bucket lifecycle (24h default).
 * - Explicit synthesized-speech labeling.
 * - Never auto-injects audio into emergency call channels without policy + explicit flag.
 */
export async function synthesizeEnglishSpeechViaAwsPolly(params: {
  session: AslSession;
  policy: AslTenantPolicy;
  englishText: string;
  identity: "MALE" | "FEMALE";
}): Promise<SynthesizedSpeechOutput> {
  const durationMs = Math.min(15_000, Math.max(800, params.englishText.length * 55));
  const notice = "AI-synthesized English speech generated from ASL translation (not human interpreter voice).";

  if (env.aslMock || process.env.NODE_ENV === "test" || !env.aslMediaBucket) {
    return {
      contentType: "audio/mpeg",
      durationMs,
      engine: "mock",
      aiSynthesizedSpeechNotice: notice,
      isMock: true,
    };
  }

  try {
    const { PollyClient, SynthesizeSpeechCommand } = await import("@aws-sdk/client-polly");
    const polly = new PollyClient({ region: env.region });
    const voiceId = params.identity === "MALE" ? "Matthew" : "Joanna";
    const speech = await polly.send(
      new SynthesizeSpeechCommand({
        Text: params.englishText,
        OutputFormat: "mp3",
        VoiceId: voiceId,
        Engine: "neural",
        LanguageCode: "en-US",
      }),
    );
    const bytes = speech.AudioStream
      ? Buffer.from(await speech.AudioStream.transformToByteArray())
      : Buffer.alloc(0);
    if (!bytes.length) {
      return {
        contentType: "audio/mpeg",
        durationMs,
        engine: "aws_polly",
        aiSynthesizedSpeechNotice: notice,
        isMock: false,
      };
    }

    const s3Key = `asl-ephemeral/${params.session.agencyId}/${params.session.sessionId}/${makeId("polly")}.mp3`;
    await s3.send(
      new PutObjectCommand({
        Bucket: env.aslMediaBucket,
        Key: s3Key,
        Body: bytes,
        ContentType: "audio/mpeg",
        ServerSideEncryption: "AES256",
        Tagging: `agencyId=${encodeURIComponent(params.session.agencyId)}&retentionHours=${params.policy.mediaRetentionHours}`,
      }),
    );
    const audioUrl = await getSignedUrl(
      s3,
      new GetObjectCommand({ Bucket: env.aslMediaBucket, Key: s3Key }),
      { expiresIn: 300 },
    );
    return {
      audioUrl,
      s3Key,
      contentType: "audio/mpeg",
      durationMs,
      engine: "aws_polly",
      aiSynthesizedSpeechNotice: notice,
      isMock: false,
    };
  } catch (err) {
    logAslEvent(
      "asl.polly_synthesis_failed",
      {
        agencyId: params.session.agencyId,
        sessionId: params.session.sessionId,
        error: err instanceof Error ? err.message : String(err),
      },
      "warn",
    );
    throw err;
  }
}

export async function transcribeEnglishSpeechViaAwsTranscribe(params: {
  session: AslSession;
  audioBase64: string;
}): Promise<SpeechTranscriptionOutput> {
  if (env.aslMock || process.env.NODE_ENV === "test") {
    return {
      englishText: "[MOCK AWS TRANSCRIBE] Help is on the way. Please stay in camera view.",
      confidence: 0.93,
      engine: "mock",
      isMock: true,
    };
  }

  const pcm = Buffer.from(params.audioBase64, "base64");
  if (pcm.length < 320) {
    return {
      englishText: "",
      confidence: 0,
      engine: "aws_transcribe",
      isMock: false,
    };
  }

  const { TranscribeStreamingClient, StartStreamTranscriptionCommand } = await import(
    "@aws-sdk/client-transcribe-streaming"
  );
  const client = new TranscribeStreamingClient({ region: env.region });
  async function* audioStream() {
    yield { AudioEvent: { AudioChunk: pcm } };
  }
  const out = await client.send(
    new StartStreamTranscriptionCommand({
      LanguageCode: "en-US",
      MediaEncoding: "pcm",
      MediaSampleRateHertz: 16000,
      AudioStream: audioStream(),
    }),
  );
  let englishText = "";
  let confidence = 0.85;
  if (out.TranscriptResultStream) {
    for await (const event of out.TranscriptResultStream) {
      const results = event.TranscriptEvent?.Transcript?.Results ?? [];
      for (const r of results) {
        if (r.IsPartial) continue;
        const alt = r.Alternatives?.[0];
        if (alt?.Transcript) {
          englishText = alt.Transcript;
          confidence = alt.Items?.[0]?.Confidence ?? 0.88;
        }
      }
    }
  }
  return {
    englishText: englishText.trim(),
    confidence,
    engine: "aws_transcribe",
    isMock: false,
  };
}
