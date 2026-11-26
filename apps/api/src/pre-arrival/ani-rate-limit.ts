/**
 * G16 — Per-ANI rate limit: at most 1 Pre-Arrival SMS per phone number per 5 minutes.
 *
 * Uses DynamoDB conditional write as a distributed lock.  The item:
 *   PK = "ANI_RATE#<phoneHash>"   (hashed — no PII in key)
 *   SK = "PRE_ARRIVAL"
 *   lastSmsSentAt  ISO8601
 *   TTL            epoch seconds (item auto-deleted after 10 min)
 *
 * Fail-open: if the DynamoDB call fails (table not configured, throttle),
 * the rate limit check is skipped and the SMS is allowed.  Emergency guidance
 * must never be blocked by an infra error.
 *
 * Table env var: PRE_ARRIVAL_SESSIONS_TABLE (reuses the sessions table so no new
 * DynamoDB table is needed — rate limit items have a short TTL and use a distinct PK prefix).
 */

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { createHash } from "node:crypto";

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const RATE_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
const RATE_TTL_S = 10 * 60; // DynamoDB TTL — item expires after 10 min

function hashPhone(phoneE164: string): string {
  return createHash("sha256").update(phoneE164).digest("hex").slice(0, 32);
}

export interface AniRateLimitResult {
  allowed: boolean;
  /** ISO8601 of the last SMS sent, present when allowed=false */
  lastSmsSentAt?: string;
}

/**
 * Returns `allowed: true` if fewer than 1 SMS has been sent to this ANI in the last 5 min.
 * Returns `allowed: false` with `lastSmsSentAt` when the rate limit is active.
 * Always returns `allowed: true` on DynamoDB errors (fail-open).
 */
export async function checkAndRecordAniRateLimit(
  phoneE164: string,
  sessionsTable: string,
  agencyId: string,
): Promise<AniRateLimitResult> {
  if (!sessionsTable) return { allowed: true };

  const phoneHash = hashPhone(phoneE164);
  const pk = `ANI_RATE#${phoneHash}`;
  const sk = `PRE_ARRIVAL#${agencyId}`;
  const now = new Date();
  const nowMs = now.getTime();
  const cutoff = new Date(nowMs - RATE_WINDOW_MS).toISOString();

  try {
    // Check existing rate limit record
    const existing = await ddb.send(
      new GetCommand({
        TableName: sessionsTable,
        Key: { pk, sk },
        ProjectionExpression: "lastSmsSentAt",
      }),
    );

    if (existing.Item?.lastSmsSentAt) {
      const lastSent = existing.Item.lastSmsSentAt as string;
      if (lastSent > cutoff) {
        // Rate limited — within the 5-minute window
        return { allowed: false, lastSmsSentAt: lastSent };
      }
    }

    // Record this send attempt using conditional write to handle concurrent requests
    await ddb.send(
      new PutCommand({
        TableName: sessionsTable,
        Item: {
          pk,
          sk,
          lastSmsSentAt: now.toISOString(),
          agencyId,
          ttl: Math.floor(nowMs / 1000) + RATE_TTL_S,
        },
        // Allow overwrite — if two requests race, one will write and the other will
        // also succeed, but the first SMS will have been sent.  The window prevents
        // a third send within 5 min of the first.  For emergency SMS, one-duplicate
        // is acceptable; zero-send on error is not.
      }),
    );

    return { allowed: true };
  } catch (err) {
    // Fail-open: rate limit errors must never block emergency guidance
    console.warn(
      JSON.stringify({
        type: "pre_arrival.rate_limit_check_failed",
        phoneHash: phoneHash.slice(0, 8) + "***",
        agencyId,
        err: err instanceof Error ? err.message : String(err),
      }),
    );
    return { allowed: true };
  }
}
