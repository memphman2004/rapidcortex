/**
 * S3 intake bridge for the Claude scheduled-run discovery engine.
 *
 * Claude's cloud environment can reach S3 but not the NexiQ Signals API, so the
 * scheduled run drops `nexiq_signals_YYYY-MM-DD.json` into the intake bucket.
 * S3 → EventBridge "Object Created" triggers this Lambda, which reads the file,
 * validates each item with the shared Zod schema, POSTs it to
 * POST /api/signals (ingest API key from Secrets Manager), and deletes the file
 * once every item has reached a terminal state.
 *
 * The POST endpoint is idempotent (dedupeHash), so EventBridge retries after a
 * transient failure never double-ingest. Files with transient failures (5xx,
 * 401/403, 429, network) are kept so a later retry can complete them; items
 * that are permanently rejected (validation, below threshold) do not block
 * deletion.
 *
 * Mock/dev path: NEXIQ_SIGNALS_INGEST_MOCK=1 logs and skips the HTTP POST.
 */

import {
  DeleteObjectCommand,
  GetObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import type { EventBridgeHandler } from "aws-lambda";
import {
  nexiqSignalCreateBodySchema,
  type NexiqSignalCreateBody,
} from "rapid-cortex-shared";
import { env } from "../../lib/env.js";
import { resolvePlainOrSecretArn } from "../../lib/runtimeSecrets.js";

const s3 = new S3Client({});

const POST_TIMEOUT_MS = 10_000;

type S3ObjectCreatedDetail = {
  bucket?: { name?: string };
  object?: { key?: string; size?: number };
};

export type ItemOutcome = "created" | "duplicate" | "rejected" | "transient";

function log(fields: Record<string, unknown>): void {
  console.log(JSON.stringify({ fn: "nexiq-signals-s3-ingest", ...fields }));
}

function isMock(): boolean {
  const v = (process.env.NEXIQ_SIGNALS_INGEST_MOCK ?? "").trim().toLowerCase();
  return v === "1" || v === "true";
}

/** Accept a top-level JSON array or a `{ signals: [...] }` wrapper. */
export function extractSignalItems(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === "object") {
    const inner = (payload as Record<string, unknown>).signals;
    if (Array.isArray(inner)) return inner;
  }
  return [];
}

/**
 * Terminal vs transient classification. Auth/rate-limit/5xx responses mean the
 * file could succeed on retry (config or availability problem), never that the
 * items themselves are bad — so they keep the file.
 */
export function classifyStatus(status: number): ItemOutcome {
  if (status >= 500 || status === 401 || status === 403 || status === 429) {
    return "transient";
  }
  if (status === 201) return "created";
  // Other 2xx is the endpoint's idempotent `{ duplicate: true }` path; 4xx is a
  // permanent per-item rejection (validation / below_threshold).
  return status >= 400 ? "rejected" : "duplicate";
}

async function postSignal(
  apiBaseUrl: string,
  apiKey: string,
  item: NexiqSignalCreateBody,
): Promise<{ outcome: ItemOutcome; status?: number }> {
  if (isMock()) return { outcome: "created" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), POST_TIMEOUT_MS);
  try {
    const res = await fetch(`${apiBaseUrl}/api/signals`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-nexcort-signals-key": apiKey,
      },
      body: JSON.stringify(item),
      signal: controller.signal,
    });
    return { outcome: classifyStatus(res.status), status: res.status };
  } catch {
    return { outcome: "transient" };
  } finally {
    clearTimeout(timer);
  }
}

export const handler: EventBridgeHandler<"Object Created", S3ObjectCreatedDetail, void> = async (
  event,
) => {
  const bucket = event.detail?.bucket?.name;
  const rawKey = event.detail?.object?.key;
  if (!bucket || !rawKey) {
    log({ msg: "missing_bucket_or_key", eventId: event.id });
    return;
  }
  // EventBridge delivers S3 object keys URL-encoded (+ for spaces).
  const key = decodeURIComponent(rawKey.replace(/\+/g, " "));
  if (!key.toLowerCase().endsWith(".json")) {
    log({ msg: "skip_non_json", key });
    return;
  }
  if (!env.enableNexiqSignalsS3Ingest) {
    log({ msg: "disabled", key });
    return;
  }

  const apiBaseUrl = (process.env.NEXIQ_SIGNALS_API_BASE_URL ?? "").trim();
  const secretArn = (process.env.NEXIQ_SIGNALS_INGEST_API_KEY_SECRET_ARN ?? "").trim();
  if (!isMock() && (!apiBaseUrl || !secretArn)) {
    // Keep the file — a config fix lets the next drop (or manual re-invoke) succeed.
    log({ msg: "not_configured", key, hasBaseUrl: Boolean(apiBaseUrl), hasSecretArn: Boolean(secretArn) });
    return;
  }

  let text = "";
  try {
    const obj = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    text = (await obj.Body?.transformToString("utf-8")) ?? "";
  } catch (err) {
    log({ msg: "s3_read_failed", key, error: err instanceof Error ? err.message : String(err) });
    return;
  }

  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    // Permanently unparseable — keep for operator inspection, no retry will help.
    log({ msg: "invalid_json", key, bytes: text.length });
    return;
  }

  const items = extractSignalItems(payload);
  if (items.length === 0) {
    log({ msg: "no_items", key });
    await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    return;
  }

  const apiKey = isMock()
    ? ""
    : (
        await resolvePlainOrSecretArn(undefined, secretArn, { preferredField: "apiKey" })
      ).trim();
  if (!isMock() && !apiKey) {
    log({ msg: "api_key_unresolved", key });
    return;
  }

  const counts: Record<ItemOutcome, number> = {
    created: 0,
    duplicate: 0,
    rejected: 0,
    transient: 0,
  };
  for (const [index, raw] of items.entries()) {
    const parsed = nexiqSignalCreateBodySchema.safeParse(raw);
    if (!parsed.success) {
      counts.rejected += 1;
      log({
        msg: "item_invalid",
        key,
        index,
        issues: parsed.error.issues
          .slice(0, 3)
          .map((i) => `${i.path.join(".")}:${i.message}`),
      });
      continue;
    }
    const { outcome, status } = await postSignal(apiBaseUrl, apiKey, parsed.data);
    counts[outcome] += 1;
    log({ msg: "item_posted", key, index, dedupeHash: parsed.data.dedupeHash, outcome, status });
  }

  if (counts.transient === 0) {
    await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    log({ msg: "intake_deleted", key, ...counts });
  } else {
    log({ msg: "intake_kept_for_retry", key, ...counts });
  }
};
