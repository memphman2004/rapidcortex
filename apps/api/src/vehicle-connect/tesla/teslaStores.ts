/**
 * Platform-domain stores for Vehicle Connect Tesla OAuth state, rotating participant
 * connections, and platform audit events.
 *
 * Tenancy exception: governed by ADR-VC-003 (accepted 2026-11-29).
 * All records in these stores belong strictly to the Platform Participant Domain
 * (`PARTICIPANT#{participantId}` / `OAUTH_STATE#{stateHash}` / `SUBJECT#{participantId}`) —
 * agency roles have zero IAM access to these tables, and participant PII / tokens are never
 * exposed to any agency API.
 */

import { createHash, timingSafeEqual } from "node:crypto";
import {
  ConditionalCheckFailedException,
} from "@aws-sdk/client-dynamodb";
import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  UpdateCommand,
  type DynamoDBDocumentClient,
} from "@aws-sdk/lib-dynamodb";
import type {
  TeslaConnectionStatus,
  TeslaVirtualKeyStatus,
  VehicleConnectPlatformAuditEvent,
  VehicleConnectPlatformAuditEventType,
} from "rapid-cortex-shared/vehicle-connect";
import type { PlatformAuditWriter } from "../platform/audit/platformAuditWriter.js";
import type { AuditSinkPort } from "../platform/ports.js";

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function constantTimeHexEqual(hexA: string, hexB: string): boolean {
  if (hexA.length !== hexB.length || hexA.length === 0 || hexA.length % 2 !== 0) {
    return false;
  }
  const bufA = Buffer.from(hexA, "hex");
  const bufB = Buffer.from(hexB, "hex");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

// ── 1. Single-Use OAuth State Store ───────────────────────────────────────────

export interface StoredTeslaOAuthState {
  stateHash: string;
  participantId: string;
  /** SHA-256 of `__Host-vc_tesla_state` cookie token (protects callback even when `__Host-vc_session` is `SameSite=Strict`). */
  browserBindingHash: string;
  /** KMS-envelope-encrypted PKCE `code_verifier`. */
  encryptedCodeVerifier: string;
  redirectUri: string;
  scopes: string[];
  returnPath: string;
  participantAuthTime: number;
  createdAt: string;
  expiresAtEpochSeconds: number;
  ttl: number;
}

export interface TeslaOAuthStateStore {
  putPendingState(record: StoredTeslaOAuthState): Promise<void>;
  /**
   * Atomically consumes and deletes the state record so a `state` nonce can NEVER be used twice.
   * Returns `null` if missing, already consumed, expired, or browser-binding cookie mismatches.
   */
  consumePendingState(params: {
    rawState: string;
    rawBrowserBindingToken: string;
    nowEpochSeconds?: number;
  }): Promise<StoredTeslaOAuthState | null>;
}

export class DynamoTeslaOAuthStateStore implements TeslaOAuthStateStore {
  constructor(
    private readonly ddb: DynamoDBDocumentClient,
    private readonly tableName: string,
  ) {}

  async putPendingState(record: StoredTeslaOAuthState): Promise<void> {
    await this.ddb.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          pk: `OAUTH_STATE#${record.stateHash}`,
          sk: "TESLA",
          ...record,
        },
        ConditionExpression: "attribute_not_exists(pk)",
      }),
    );
  }

  async consumePendingState(params: {
    rawState: string;
    rawBrowserBindingToken: string;
    nowEpochSeconds?: number;
  }): Promise<StoredTeslaOAuthState | null> {
    if (!params.rawState || !params.rawBrowserBindingToken) return null;
    const stateHash = sha256Hex(params.rawState);
    const candidateBrowserHash = sha256Hex(params.rawBrowserBindingToken);
    const now = params.nowEpochSeconds ?? Math.floor(Date.now() / 1000);

    try {
      const deleted = await this.ddb.send(
        new DeleteCommand({
          TableName: this.tableName,
          Key: { pk: `OAUTH_STATE#${stateHash}`, sk: "TESLA" },
          ConditionExpression: "attribute_exists(pk) AND expiresAtEpochSeconds > :now",
          ExpressionAttributeValues: { ":now": now },
          ReturnValues: "ALL_OLD",
        }),
      );
      const item = deleted.Attributes as StoredTeslaOAuthState | undefined;
      if (!item) return null;
      if (!constantTimeHexEqual(item.browserBindingHash, candidateBrowserHash)) {
        return null;
      }
      return item;
    } catch (err) {
      if (err instanceof ConditionalCheckFailedException) {
        return null;
      }
      throw err;
    }
  }
}

export class InMemoryTeslaOAuthStateStore implements TeslaOAuthStateStore {
  private readonly items = new Map<string, StoredTeslaOAuthState>();

  async putPendingState(record: StoredTeslaOAuthState): Promise<void> {
    if (this.items.has(record.stateHash)) {
      throw new Error("Duplicate OAuth state hash");
    }
    this.items.set(record.stateHash, { ...record });
  }

  async consumePendingState(params: {
    rawState: string;
    rawBrowserBindingToken: string;
    nowEpochSeconds?: number;
  }): Promise<StoredTeslaOAuthState | null> {
    if (!params.rawState || !params.rawBrowserBindingToken) return null;
    const stateHash = sha256Hex(params.rawState);
    const item = this.items.get(stateHash);
    // Always delete on lookup attempt so probing invalidates the single-use nonce.
    this.items.delete(stateHash);
    if (!item) return null;
    const now = params.nowEpochSeconds ?? Math.floor(Date.now() / 1000);
    if (item.expiresAtEpochSeconds <= now) return null;
    const candidateBrowserHash = sha256Hex(params.rawBrowserBindingToken);
    if (!constantTimeHexEqual(item.browserBindingHash, candidateBrowserHash)) {
      return null;
    }
    return item;
  }
}

// ── 2. Participant Tesla Connection Store (Refresh-Token Rotation Safe) ──────

export interface StoredTeslaConnection {
  connectionId: string;
  participantId: string;
  manufacturer: "tesla";
  status: TeslaConnectionStatus;
  /** Monotonically incremented on initial link and every refresh-token rotation. */
  tokenGeneration: number;
  encryptedAccessToken: string;
  encryptedRefreshToken: string;
  /** Non-reversible SHA-256 digest of the active refresh token (rotation verification only). */
  refreshTokenDigest: string;
  accessTokenExpiresAtMs: number;
  scopes: string[];
  fleetApiBaseUrl: string;
  virtualKeyStatus: TeslaVirtualKeyStatus;
  linkedAt: string;
  lastRefreshedAt: string;
  revokedAt?: string | null;
  refreshLockUntilMs?: number;
}

export interface TeslaConnectionStore {
  getConnection(participantId: string): Promise<StoredTeslaConnection | null>;
  upsertInitialConnection(record: StoredTeslaConnection): Promise<void>;
  /**
   * Attempts to acquire a short-lived refresh lease on `expectedGeneration` so concurrent
   * callers do not send duplicate `refresh_token` requests to Tesla (which would trigger
   * Tesla's single-use refresh-token replay protection).
   */
  tryAcquireRefreshLease(params: {
    participantId: string;
    expectedGeneration: number;
    nowMs: number;
    leaseDurationMs: number;
  }): Promise<boolean>;
  /**
   * Atomically commits rotated tokens (`expectedGeneration -> expectedGeneration + 1`)
   * and clears the refresh lease. Returns `false` if another worker already rotated.
   */
  commitRotatedTokens(params: {
    participantId: string;
    expectedGeneration: number;
    newGeneration: number;
    encryptedAccessToken: string;
    encryptedRefreshToken: string;
    refreshTokenDigest: string;
    accessTokenExpiresAtMs: number;
    scopes: string[];
    refreshedAtIso: string;
  }): Promise<boolean>;
  markReauthRequired(participantId: string, expectedGeneration: number, nowIso: string): Promise<void>;
  revokeConnection(participantId: string, nowIso: string): Promise<void>;
  updateVirtualKeyStatus(
    participantId: string,
    virtualKeyStatus: TeslaVirtualKeyStatus,
    nowIso: string,
  ): Promise<void>;
}

export class DynamoTeslaConnectionStore implements TeslaConnectionStore {
  constructor(
    private readonly ddb: DynamoDBDocumentClient,
    private readonly tableName: string,
  ) {}

  private key(participantId: string) {
    return { pk: `PARTICIPANT#${participantId}`, sk: "CONN#tesla" };
  }

  async getConnection(participantId: string): Promise<StoredTeslaConnection | null> {
    const out = await this.ddb.send(
      new GetCommand({
        TableName: this.tableName,
        Key: this.key(participantId),
        ConsistentRead: true,
      }),
    );
    return (out.Item as StoredTeslaConnection | undefined) ?? null;
  }

  async upsertInitialConnection(record: StoredTeslaConnection): Promise<void> {
    await this.ddb.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          ...this.key(record.participantId),
          ...record,
        },
      }),
    );
  }

  async tryAcquireRefreshLease(params: {
    participantId: string;
    expectedGeneration: number;
    nowMs: number;
    leaseDurationMs: number;
  }): Promise<boolean> {
    try {
      await this.ddb.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: this.key(params.participantId),
          UpdateExpression: "SET refreshLockUntilMs = :until",
          ConditionExpression:
            "attribute_exists(pk) AND #status = :active AND tokenGeneration = :gen AND (attribute_not_exists(refreshLockUntilMs) OR refreshLockUntilMs < :now)",
          ExpressionAttributeNames: { "#status": "status" },
          ExpressionAttributeValues: {
            ":active": "active",
            ":gen": params.expectedGeneration,
            ":now": params.nowMs,
            ":until": params.nowMs + params.leaseDurationMs,
          },
        }),
      );
      return true;
    } catch (err) {
      if (err instanceof ConditionalCheckFailedException) {
        return false;
      }
      throw err;
    }
  }

  async commitRotatedTokens(params: {
    participantId: string;
    expectedGeneration: number;
    newGeneration: number;
    encryptedAccessToken: string;
    encryptedRefreshToken: string;
    refreshTokenDigest: string;
    accessTokenExpiresAtMs: number;
    scopes: string[];
    refreshedAtIso: string;
  }): Promise<boolean> {
    try {
      await this.ddb.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: this.key(params.participantId),
          UpdateExpression:
            "SET tokenGeneration = :newGen, encryptedAccessToken = :at, encryptedRefreshToken = :rt, refreshTokenDigest = :rtd, accessTokenExpiresAtMs = :exp, scopes = :sc, lastRefreshedAt = :now REMOVE refreshLockUntilMs",
          ConditionExpression:
            "attribute_exists(pk) AND #status = :active AND tokenGeneration = :expectedGen",
          ExpressionAttributeNames: { "#status": "status" },
          ExpressionAttributeValues: {
            ":active": "active",
            ":expectedGen": params.expectedGeneration,
            ":newGen": params.newGeneration,
            ":at": params.encryptedAccessToken,
            ":rt": params.encryptedRefreshToken,
            ":rtd": params.refreshTokenDigest,
            ":exp": params.accessTokenExpiresAtMs,
            ":sc": params.scopes,
            ":now": params.refreshedAtIso,
          },
        }),
      );
      return true;
    } catch (err) {
      if (err instanceof ConditionalCheckFailedException) {
        return false;
      }
      throw err;
    }
  }

  async markReauthRequired(
    participantId: string,
    expectedGeneration: number,
    nowIso: string,
  ): Promise<void> {
    try {
      await this.ddb.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: this.key(participantId),
          UpdateExpression:
            "SET #status = :reauth, lastRefreshedAt = :now REMOVE refreshLockUntilMs",
          ConditionExpression: "attribute_exists(pk) AND tokenGeneration = :gen",
          ExpressionAttributeNames: { "#status": "status" },
          ExpressionAttributeValues: {
            ":reauth": "reauth_required",
            ":gen": expectedGeneration,
            ":now": nowIso,
          },
        }),
      );
    } catch (err) {
      if (!(err instanceof ConditionalCheckFailedException)) throw err;
    }
  }

  async revokeConnection(participantId: string, nowIso: string): Promise<void> {
    try {
      await this.ddb.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: this.key(participantId),
          UpdateExpression:
            "SET #status = :revoked, revokedAt = :now, encryptedAccessToken = :empty, encryptedRefreshToken = :empty, refreshTokenDigest = :empty REMOVE refreshLockUntilMs",
          ConditionExpression: "attribute_exists(pk)",
          ExpressionAttributeNames: { "#status": "status" },
          ExpressionAttributeValues: {
            ":revoked": "revoked",
            ":now": nowIso,
            ":empty": "",
          },
        }),
      );
    } catch (err) {
      if (!(err instanceof ConditionalCheckFailedException)) throw err;
    }
  }

  async updateVirtualKeyStatus(
    participantId: string,
    virtualKeyStatus: TeslaVirtualKeyStatus,
    nowIso: string,
  ): Promise<void> {
    await this.ddb.send(
      new UpdateCommand({
        TableName: this.tableName,
        Key: this.key(participantId),
        UpdateExpression: "SET virtualKeyStatus = :vks, lastRefreshedAt = :now",
        ConditionExpression: "attribute_exists(pk)",
        ExpressionAttributeValues: {
          ":vks": virtualKeyStatus,
          ":now": nowIso,
        },
      }),
    );
  }
}

export class InMemoryTeslaConnectionStore implements TeslaConnectionStore {
  private readonly items = new Map<string, StoredTeslaConnection>();

  async getConnection(participantId: string): Promise<StoredTeslaConnection | null> {
    const row = this.items.get(participantId);
    return row ? { ...row, scopes: [...row.scopes] } : null;
  }

  async upsertInitialConnection(record: StoredTeslaConnection): Promise<void> {
    this.items.set(record.participantId, { ...record, scopes: [...record.scopes] });
  }

  async tryAcquireRefreshLease(params: {
    participantId: string;
    expectedGeneration: number;
    nowMs: number;
    leaseDurationMs: number;
  }): Promise<boolean> {
    const row = this.items.get(params.participantId);
    if (!row || row.status !== "active" || row.tokenGeneration !== params.expectedGeneration) {
      return false;
    }
    if (row.refreshLockUntilMs !== undefined && row.refreshLockUntilMs >= params.nowMs) {
      return false;
    }
    row.refreshLockUntilMs = params.nowMs + params.leaseDurationMs;
    return true;
  }

  async commitRotatedTokens(params: {
    participantId: string;
    expectedGeneration: number;
    newGeneration: number;
    encryptedAccessToken: string;
    encryptedRefreshToken: string;
    refreshTokenDigest: string;
    accessTokenExpiresAtMs: number;
    scopes: string[];
    refreshedAtIso: string;
  }): Promise<boolean> {
    const row = this.items.get(params.participantId);
    if (!row || row.status !== "active" || row.tokenGeneration !== params.expectedGeneration) {
      return false;
    }
    row.tokenGeneration = params.newGeneration;
    row.encryptedAccessToken = params.encryptedAccessToken;
    row.encryptedRefreshToken = params.encryptedRefreshToken;
    row.refreshTokenDigest = params.refreshTokenDigest;
    row.accessTokenExpiresAtMs = params.accessTokenExpiresAtMs;
    row.scopes = [...params.scopes];
    row.lastRefreshedAt = params.refreshedAtIso;
    delete row.refreshLockUntilMs;
    return true;
  }

  async markReauthRequired(
    participantId: string,
    expectedGeneration: number,
    nowIso: string,
  ): Promise<void> {
    const row = this.items.get(participantId);
    if (!row || row.tokenGeneration !== expectedGeneration) return;
    row.status = "reauth_required";
    row.lastRefreshedAt = nowIso;
    delete row.refreshLockUntilMs;
  }

  async revokeConnection(participantId: string, nowIso: string): Promise<void> {
    const row = this.items.get(participantId);
    if (!row) return;
    row.status = "revoked";
    row.revokedAt = nowIso;
    row.encryptedAccessToken = "";
    row.encryptedRefreshToken = "";
    row.refreshTokenDigest = "";
    delete row.refreshLockUntilMs;
  }

  async updateVirtualKeyStatus(
    participantId: string,
    virtualKeyStatus: TeslaVirtualKeyStatus,
    nowIso: string,
  ): Promise<void> {
    const row = this.items.get(participantId);
    if (!row) throw new Error("Connection not found");
    row.virtualKeyStatus = virtualKeyStatus;
    row.lastRefreshedAt = nowIso;
  }
}

// ── 3. Platform audit (ADR-VC-007 C4) ─────────────────────────────────────────
//
// There is exactly ONE audit pipeline: `PlatformAuditWriter` (redaction + never-throws). Tesla code emits
// through `TeslaAuditEmitter`, a thin adapter over it. The Dynamo sink below only persists events that
// `buildPlatformAuditEvent` has already redacted.

/** Persists already-redacted platform audit events in the platform participant table. */
export class DynamoPlatformAuditSink implements AuditSinkPort {
  constructor(
    private readonly ddb: DynamoDBDocumentClient,
    private readonly tableName: string,
  ) {}

  async put(event: VehicleConnectPlatformAuditEvent): Promise<void> {
    await this.ddb.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          pk: `SUBJECT#${event.actor.id}`,
          sk: `AUDIT#${event.occurredAt}#${event.eventId}`,
          ...event,
        },
        ConditionExpression: "attribute_not_exists(pk) AND attribute_not_exists(sk)",
      }),
    );
  }
}

export interface TeslaAuditEmitter {
  emit(
    subjectId: string,
    eventType: VehicleConnectPlatformAuditEventType,
    details?: Record<string, unknown>,
    outcome?: VehicleConnectPlatformAuditEvent["outcome"],
  ): Promise<void>;
}

function inferOutcome(eventType: string): VehicleConnectPlatformAuditEvent["outcome"] {
  if (/(failed|invalid)/i.test(eventType)) return "failure";
  if (/(blocked|violation|rate_limited|denied|unapproved)/i.test(eventType)) return "denied";
  return "success";
}

/**
 * Adapts `PlatformAuditWriter` to the Tesla emit signature. `subjectId` is a participant id, or
 * "PLATFORM" for events with no participant (recorded as a `system` actor).
 */
export function createTeslaAuditEmitter(writer: PlatformAuditWriter, opts: { agencyId?: string } = {}): TeslaAuditEmitter {
  return {
    async emit(subjectId, eventType, details = {}, outcome) {
      await writer.record({
        eventType,
        actor: subjectId === "PLATFORM" ? { type: "system", id: "tesla-integration" } : { type: "participant", id: subjectId },
        outcome: outcome ?? inferOutcome(eventType),
        agencyId: opts.agencyId,
        details,
      });
    },
  };
}
