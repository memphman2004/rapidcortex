import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import {
  createFailClosedAslPolicy,
  createFailClosedProviderConfig,
  type AslAnnouncement,
  type AslConsentRecord,
  type AslSession,
  type AslTenantPolicy,
  type AslTenantProviderConfig,
  type AslTranscriptSegment,
  type AslUsagePeriodSummary,
} from "rapid-cortex-shared";
import { env } from "../lib/env.js";
import { ddb } from "../repositories/baseRepository.js";

function table(): string {
  return env.aslTable;
}

export function agencyPk(agencyId: string): string {
  return `AGENCY#${agencyId}`;
}

export function sessionSk(sessionId: string): string {
  return `SESSION#${sessionId}`;
}

export function segmentSk(createdAt: string, segmentId: string): string {
  return `SEG#${createdAt}#${segmentId}`;
}

export function consentSk(sessionId: string, consentId: string): string {
  return `CONSENT#${sessionId}#${consentId}`;
}

export function usageSk(period: string): string {
  return `USAGE#${period}`;
}

export function announcementSk(announcementId: string): string {
  return `ANNOUNCEMENT#${announcementId}`;
}

export function webhookReplaySk(eventId: string): string {
  return `WEBHOOK_REPLAY#${eventId}`;
}

const POLICY_SK = "CONFIG#POLICY";
const PROVIDER_CONFIG_SK = "CONFIG#PROVIDERS";

export function currentYmPeriod(d = new Date()): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function emptyUsage(agencyId: string, period: string): AslUsagePeriodSummary {
  return {
    agencyId,
    period,
    translationSeconds: 0,
    translationMinutes: 0,
    interpreterSeconds: 0,
    interpreterMinutes: 0,
    recognitionRequests: 0,
    avatarGenerationRequests: 0,
    speechSynthesisRequests: 0,
    interpreterRequests: 0,
    escalationsCount: 0,
    failedRequests: 0,
    failureRate: 0,
    avgLatencyMs: 0,
    estimatedVendorChargeUsd: null,
    reconciledVendorChargeUsd: null,
    pricingNote:
      "Vendor unit pricing is not hardcoded; estimated and reconciled charges remain null until agency vendor rate tables or invoices are linked.",
    costAlertTriggered: false,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Multi-tenant DynamoDB store for NexCort iQ Translate — ASL.
 * All operational records use partition key `AGENCY#{agencyId}` to enforce hard tenant isolation.
 * Includes an explicit in-memory fallback ONLY when `ASL_TABLE` is unset in local/Vitest runs.
 */
class AslMemoryFallback {
  readonly items = new Map<string, Record<string, unknown>>();
  clear() {
    this.items.clear();
  }
}

export const aslMemoryFallback = new AslMemoryFallback();

function memKey(pk: string, sk: string): string {
  return `${pk}::${sk}`;
}

function stripKeys<T>(item: Record<string, unknown> | undefined): T | null {
  if (!item) return null;
  const { pk: _pk, sk: _sk, gsi1pk: _g1p, gsi1sk: _g1s, ttl: _ttl, ...rest } = item;
  return rest as unknown as T;
}

export const aslStore = {
  async getPolicy(agencyId: string): Promise<AslTenantPolicy> {
    const t = table();
    const pk = agencyPk(agencyId);
    if (!t) {
      const hit = aslMemoryFallback.items.get(memKey(pk, POLICY_SK));
      return stripKeys<AslTenantPolicy>(hit) ?? createFailClosedAslPolicy(agencyId);
    }
    const res = await ddb.send(new GetCommand({ TableName: t, Key: { pk, sk: POLICY_SK } }));
    return stripKeys<AslTenantPolicy>(res.Item) ?? createFailClosedAslPolicy(agencyId);
  },

  async putPolicy(policy: AslTenantPolicy): Promise<void> {
    const t = table();
    const pk = agencyPk(policy.agencyId);
    const item = { ...policy, pk, sk: POLICY_SK };
    if (!t) {
      aslMemoryFallback.items.set(memKey(pk, POLICY_SK), item);
      return;
    }
    await ddb.send(new PutCommand({ TableName: t, Item: item }));
  },

  async getProviderConfig(agencyId: string): Promise<AslTenantProviderConfig> {
    const t = table();
    const pk = agencyPk(agencyId);
    if (!t) {
      const hit = aslMemoryFallback.items.get(memKey(pk, PROVIDER_CONFIG_SK));
      return stripKeys<AslTenantProviderConfig>(hit) ?? createFailClosedProviderConfig(agencyId);
    }
    const res = await ddb.send(
      new GetCommand({ TableName: t, Key: { pk, sk: PROVIDER_CONFIG_SK } }),
    );
    return (
      stripKeys<AslTenantProviderConfig>(res.Item) ?? createFailClosedProviderConfig(agencyId)
    );
  },

  async putProviderConfig(config: AslTenantProviderConfig): Promise<void> {
    const t = table();
    const pk = agencyPk(config.agencyId);
    const item = { ...config, pk, sk: PROVIDER_CONFIG_SK };
    if (!t) {
      aslMemoryFallback.items.set(memKey(pk, PROVIDER_CONFIG_SK), item);
      return;
    }
    await ddb.send(new PutCommand({ TableName: t, Item: item }));
  },

  async putSession(session: AslSession): Promise<void> {
    const t = table();
    const pk = agencyPk(session.agencyId);
    const sk = sessionSk(session.sessionId);
    const item = {
      ...session,
      pk,
      sk,
      gsi1pk: `SESSION_ID#${session.sessionId}`,
      gsi1sk: pk,
    };
    if (!t) {
      aslMemoryFallback.items.set(memKey(pk, sk), item);
      return;
    }
    await ddb.send(new PutCommand({ TableName: t, Item: item }));
  },

  async getSession(agencyId: string, sessionId: string): Promise<AslSession | null> {
    const t = table();
    const pk = agencyPk(agencyId);
    const sk = sessionSk(sessionId);
    if (!t) {
      return stripKeys<AslSession>(aslMemoryFallback.items.get(memKey(pk, sk)));
    }
    const res = await ddb.send(new GetCommand({ TableName: t, Key: { pk, sk } }));
    return stripKeys<AslSession>(res.Item);
  },

  async listSessions(agencyId: string, limit = 50): Promise<AslSession[]> {
    const t = table();
    const pk = agencyPk(agencyId);
    if (!t) {
      const rows: AslSession[] = [];
      for (const [k, v] of aslMemoryFallback.items.entries()) {
        if (k.startsWith(`${pk}::SESSION#`)) {
          const parsed = stripKeys<AslSession>(v);
          if (parsed) rows.push(parsed);
        }
      }
      return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
    }
    const res = await ddb.send(
      new QueryCommand({
        TableName: t,
        KeyConditionExpression: "pk = :pk AND begins_with(sk, :prefix)",
        ExpressionAttributeValues: { ":pk": pk, ":prefix": "SESSION#" },
        ScanIndexForward: false,
        Limit: limit,
      }),
    );
    return (res.Items ?? [])
      .map((i) => stripKeys<AslSession>(i))
      .filter((x): x is AslSession => Boolean(x))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async putConsent(consent: AslConsentRecord): Promise<void> {
    const t = table();
    const pk = agencyPk(consent.agencyId);
    const sk = consentSk(consent.sessionId, consent.consentId);
    const item = { ...consent, pk, sk };
    if (!t) {
      aslMemoryFallback.items.set(memKey(pk, sk), item);
      return;
    }
    await ddb.send(new PutCommand({ TableName: t, Item: item }));
  },

  async putSegment(segment: AslTranscriptSegment): Promise<void> {
    const t = table();
    const pk = agencyPk(segment.agencyId);
    const sk = segmentSk(segment.createdAt, segment.segmentId);
    // Transcript segments inside a session store sub-keys scoped by sessionId on GSI or prefix filter
    const scopedSk = `SESSION_SEG#${segment.sessionId}#${segment.createdAt}#${segment.segmentId}`;
    const item = { ...segment, pk, sk: scopedSk, legacySk: sk };
    if (!t) {
      aslMemoryFallback.items.set(memKey(pk, scopedSk), item);
      return;
    }
    await ddb.send(new PutCommand({ TableName: t, Item: item }));
  },

  async listSegments(agencyId: string, sessionId: string, limit = 200): Promise<AslTranscriptSegment[]> {
    const t = table();
    const pk = agencyPk(agencyId);
    const prefix = `SESSION_SEG#${sessionId}#`;
    if (!t) {
      const rows: AslTranscriptSegment[] = [];
      for (const [k, v] of aslMemoryFallback.items.entries()) {
        if (k.startsWith(`${pk}::${prefix}`)) {
          const s = stripKeys<AslTranscriptSegment>(v);
          if (s) rows.push(s);
        }
      }
      return rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(-limit);
    }
    const res = await ddb.send(
      new QueryCommand({
        TableName: t,
        KeyConditionExpression: "pk = :pk AND begins_with(sk, :prefix)",
        ExpressionAttributeValues: { ":pk": pk, ":prefix": prefix },
        ScanIndexForward: true,
        Limit: limit,
      }),
    );
    return (res.Items ?? [])
      .map((i) => stripKeys<AslTranscriptSegment>(i))
      .filter((x): x is AslTranscriptSegment => Boolean(x));
  },

  async deleteSessionMediaReferences(agencyId: string, sessionId: string): Promise<void> {
    const segments = await this.listSegments(agencyId, sessionId, 200);
    for (const seg of segments) {
      if (!seg.artifactUrl) continue;
      const updated: AslTranscriptSegment = {
        ...seg,
        artifactUrl: undefined,
        artifactExpiresAt: undefined,
      };
      await this.putSegment(updated);
    }
  },

  async recordUsageDelta(
    agencyId: string,
    delta: {
      translationSeconds?: number;
      interpreterSeconds?: number;
      recognitionRequests?: number;
      avatarGenerationRequests?: number;
      speechSynthesisRequests?: number;
      interpreterRequests?: number;
      escalationsCount?: number;
      failedRequests?: number;
      latencyMs?: number;
    },
    costAlertThresholdUsd = 500,
    period = currentYmPeriod(),
  ): Promise<AslUsagePeriodSummary> {
    const existing = await this.getUsage(agencyId, period);
    const totalCallsBefore =
      existing.recognitionRequests +
      existing.avatarGenerationRequests +
      existing.speechSynthesisRequests +
      existing.interpreterRequests;
    const newRequests =
      (delta.recognitionRequests ?? 0) +
      (delta.avatarGenerationRequests ?? 0) +
      (delta.speechSynthesisRequests ?? 0) +
      (delta.interpreterRequests ?? 0);
    const totalCallsAfter = totalCallsBefore + newRequests;
    const avgLatencyMs =
      delta.latencyMs !== undefined && totalCallsAfter > 0
        ? Math.round(
            (existing.avgLatencyMs * totalCallsBefore + delta.latencyMs) /
              Math.max(1, totalCallsAfter),
          )
        : existing.avgLatencyMs;

    const translationSeconds = existing.translationSeconds + (delta.translationSeconds ?? 0);
    const interpreterSeconds = existing.interpreterSeconds + (delta.interpreterSeconds ?? 0);
    const failedRequests = existing.failedRequests + (delta.failedRequests ?? 0);
    const next: AslUsagePeriodSummary = {
      ...existing,
      translationSeconds,
      translationMinutes: Number((translationSeconds / 60).toFixed(2)),
      interpreterSeconds,
      interpreterMinutes: Number((interpreterSeconds / 60).toFixed(2)),
      recognitionRequests: existing.recognitionRequests + (delta.recognitionRequests ?? 0),
      avatarGenerationRequests:
        existing.avatarGenerationRequests + (delta.avatarGenerationRequests ?? 0),
      speechSynthesisRequests:
        existing.speechSynthesisRequests + (delta.speechSynthesisRequests ?? 0),
      interpreterRequests: existing.interpreterRequests + (delta.interpreterRequests ?? 0),
      escalationsCount: existing.escalationsCount + (delta.escalationsCount ?? 0),
      failedRequests,
      failureRate:
        totalCallsAfter > 0 ? Number((failedRequests / totalCallsAfter).toFixed(4)) : 0,
      avgLatencyMs,
      costAlertTriggered:
        existing.estimatedVendorChargeUsd !== null &&
        existing.estimatedVendorChargeUsd >= costAlertThresholdUsd,
      updatedAt: new Date().toISOString(),
    };

    const t = table();
    const pk = agencyPk(agencyId);
    const sk = usageSk(period);
    if (!t) {
      aslMemoryFallback.items.set(memKey(pk, sk), { ...next, pk, sk });
      return next;
    }
    await ddb.send(new PutCommand({ TableName: t, Item: { ...next, pk, sk } }));
    return next;
  },

  async getUsage(agencyId: string, period = currentYmPeriod()): Promise<AslUsagePeriodSummary> {
    const t = table();
    const pk = agencyPk(agencyId);
    const sk = usageSk(period);
    if (!t) {
      return (
        stripKeys<AslUsagePeriodSummary>(aslMemoryFallback.items.get(memKey(pk, sk))) ??
        emptyUsage(agencyId, period)
      );
    }
    const res = await ddb.send(new GetCommand({ TableName: t, Key: { pk, sk } }));
    return stripKeys<AslUsagePeriodSummary>(res.Item) ?? emptyUsage(agencyId, period);
  },

  async checkAndMarkWebhookReplay(agencyId: string, eventId: string): Promise<boolean> {
    const t = table();
    const pk = agencyPk(agencyId);
    const sk = webhookReplaySk(eventId);
    const ttl = Math.floor(Date.now() / 1000) + 86_400;
    if (!t) {
      if (aslMemoryFallback.items.has(memKey(pk, sk))) return false;
      aslMemoryFallback.items.set(memKey(pk, sk), { pk, sk, eventId, ttl });
      return true;
    }
    try {
      await ddb.send(
        new PutCommand({
          TableName: t,
          Item: { pk, sk, eventId, ttl },
          ConditionExpression: "attribute_not_exists(pk)",
        }),
      );
      return true;
    } catch {
      return false;
    }
  },

  async putAnnouncement(announcement: AslAnnouncement): Promise<void> {
    const t = table();
    const pk = agencyPk(announcement.agencyId);
    const sk = announcementSk(announcement.announcementId);
    const item = { ...announcement, pk, sk };
    if (!t) {
      aslMemoryFallback.items.set(memKey(pk, sk), item);
      return;
    }
    await ddb.send(new PutCommand({ TableName: t, Item: item }));
  },

  async getAnnouncement(agencyId: string, announcementId: string): Promise<AslAnnouncement | null> {
    const t = table();
    const pk = agencyPk(agencyId);
    const sk = announcementSk(announcementId);
    if (!t) {
      return stripKeys<AslAnnouncement>(aslMemoryFallback.items.get(memKey(pk, sk)));
    }
    const res = await ddb.send(new GetCommand({ TableName: t, Key: { pk, sk } }));
    return stripKeys<AslAnnouncement>(res.Item);
  },

  async listAnnouncements(agencyId: string, limit = 50): Promise<AslAnnouncement[]> {
    const t = table();
    const pk = agencyPk(agencyId);
    if (!t) {
      const rows: AslAnnouncement[] = [];
      for (const [k, v] of aslMemoryFallback.items.entries()) {
        if (k.startsWith(`${pk}::ANNOUNCEMENT#`)) {
          const parsed = stripKeys<AslAnnouncement>(v);
          if (parsed) rows.push(parsed);
        }
      }
      return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
    }
    const res = await ddb.send(
      new QueryCommand({
        TableName: t,
        KeyConditionExpression: "pk = :pk AND begins_with(sk, :prefix)",
        ExpressionAttributeValues: { ":pk": pk, ":prefix": "ANNOUNCEMENT#" },
        ScanIndexForward: false,
        Limit: limit,
      }),
    );
    return (res.Items ?? [])
      .map((i) => stripKeys<AslAnnouncement>(i))
      .filter((x): x is AslAnnouncement => Boolean(x));
  },

  async revokePublicTokenRecord(agencyId: string, sessionId: string): Promise<void> {
    const existing = await this.getSession(agencyId, sessionId);
    if (!existing) return;
    await this.putSession({
      ...existing,
      publicCallerTokenId: undefined,
      publicCallerExpiresAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  },
};
