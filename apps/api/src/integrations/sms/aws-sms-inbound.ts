import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import type { SNSHandler } from "aws-lambda";
import { routeInboundSms } from "../../services/smsInboundRouter.js";

/**
 * Inbound (two-way) SMS from AWS End User Messaging.
 *
 * AWS publishes each inbound message to an SNS topic rather than calling an HTTP webhook,
 * so this is an SNS-triggered handler. Routing resolves the destination number to an agency
 * via the SMS routing table.
 *
 * G22 — MMS attachment handling: when the SNS payload contains mediaUrls (MMS), the
 * images are stored in S3 (bucket: INBOUND_SMS_MEDIA_BUCKET env var).  The S3 object key
 * is `mms/{YYYY-MM-DD}/{inboundMessageId}/{index}.jpg`.
 * The public S3 URL is appended to inboundParams so downstream intake can display attachments.
 */

const s3Client = new S3Client({});

type AwsInboundMessage = {
  originationNumber?: string;
  destinationNumber?: string;
  messageBody?: string;
  messageKeyword?: string;
  inboundMessageId?: string;
  /** G22 — MMS media URL list from AWS End User Messaging */
  mediaUrls?: string[];
};

/**
 * G22 — Download an MMS media URL and store it in S3.
 * Returns the S3 key on success, null on failure.
 * Never throws — MMS storage failure must not block the inbound SMS routing.
 */
async function storeMmsAttachment(
  mediaUrl: string,
  messageId: string,
  index: number,
): Promise<string | null> {
  const bucket = process.env.INBOUND_SMS_MEDIA_BUCKET?.trim();
  if (!bucket) return null;
  try {
    const res = await fetch(mediaUrl, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) {
      console.warn(
        JSON.stringify({ type: "inbound.mms", event: "download_failed", status: res.status }),
      );
      return null;
    }
    const contentType = res.headers.get("content-type") ?? "application/octet-stream";
    const ext = contentType.startsWith("image/jpeg") ? "jpg"
      : contentType.startsWith("image/png") ? "png"
      : contentType.startsWith("image/gif") ? "gif"
      : "bin";
    const date = new Date().toISOString().slice(0, 10);
    const key = `mms/${date}/${messageId}/${index}.${ext}`;
    const body = Buffer.from(await res.arrayBuffer());
    await s3Client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        // Objects are incident evidence — do not allow public access; presign on demand.
        ServerSideEncryption: "AES256",
        Metadata: { messageId, mediaUrl: mediaUrl.slice(0, 500) },
      }),
    );
    return key;
  } catch (err) {
    console.warn(
      JSON.stringify({
        type: "inbound.mms",
        event: "store_failed",
        messageId,
        err: err instanceof Error ? err.message : String(err),
      }),
    );
    return null;
  }
}

function parseInbound(raw: string): AwsInboundMessage | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    return parsed as AwsInboundMessage;
  } catch {
    return null;
  }
}

export const handler: SNSHandler = async (event) => {
  for (const record of event.Records) {
    const inbound = parseInbound(record.Sns?.Message ?? "");
    if (!inbound) {
      console.error(
        JSON.stringify({ type: "inbound.sms", provider: "aws", event: "unparseable_payload" }),
      );
      continue;
    }

    const toPhone = inbound.destinationNumber?.trim() ?? "";
    const callerPhone = inbound.originationNumber?.trim() ?? "";
    const rawBody = inbound.messageBody?.trim() ?? "";
    if (!rawBody || !toPhone) continue;

    try {
      // G22 — store MMS attachments in S3 before routing.
      const mediaUrls: string[] = Array.isArray(inbound.mediaUrls) ? inbound.mediaUrls : [];
      const s3Keys: string[] = [];
      if (mediaUrls.length > 0) {
        const messageId = inbound.inboundMessageId ?? `mms-${Date.now()}`;
        const results = await Promise.allSettled(
          mediaUrls.map((url, idx) => storeMmsAttachment(url, messageId, idx)),
        );
        for (const r of results) {
          if (r.status === "fulfilled" && r.value) s3Keys.push(r.value);
        }
      }

      const outcome = await routeInboundSms({
        toPhone,
        callerPhone,
        rawBody,
        // Canonical inbound field names so downstream intake sees one shape.
        inboundParams: {
          From: callerPhone,
          To: toPhone,
          Body: rawBody,
          MessageSid: inbound.inboundMessageId ?? "",
          Provider: "aws",
          // G22 — comma-separated S3 object keys for any MMS attachments
          ...(s3Keys.length > 0 ? { MmsS3Keys: s3Keys.join(",") } : {}),
          ...(mediaUrls.length > 0 ? { MmsCount: String(mediaUrls.length) } : {}),
        },
      });
      console.info(
        JSON.stringify({
          type: "inbound.sms",
          provider: "aws",
          event: "routed",
          outcome,
          messageId: inbound.inboundMessageId ?? null,
        }),
      );
    } catch (err) {
      // Throwing would make SNS retry and re-deliver an emergency message to intake twice.
      console.error(
        JSON.stringify({
          type: "inbound.sms",
          provider: "aws",
          event: "route_failed",
          messageId: inbound.inboundMessageId ?? null,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  }
};
