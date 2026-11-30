/**
 * Vehicle Connect retention model (Phase 1 decisions §7 and §10).
 *
 * - No nationwide evidence retention period is hardcoded. Accepted evidence is retained
 *   FOREVER (never purged) unless the owning agency has an explicit retention policy.
 * - DynamoDB TTL is never the sole evidence deletion mechanism.
 * - Legal hold and S3 Object Lock always win over a retention policy.
 */
import { z } from "zod";

export const VC_RETENTION_CATEGORIES = [
  "temporary_assistance_request",
  "expired_notification_link",
  "participant_information",
  "temporary_location_snapshot",
  "manufacturer_credentials",
  "incomplete_upload",
  "rejected_media",
  "quarantined_media",
  "accepted_evidence",
  "evidence_legal_hold",
  "audit_record",
  "derived_preview",
] as const;
export type VehicleConnectRetentionCategory = (typeof VC_RETENTION_CATEGORIES)[number];

/** Categories whose deletion must never be left to DynamoDB TTL alone. */
export const VC_TTL_FORBIDDEN_CATEGORIES: readonly VehicleConnectRetentionCategory[] = [
  "accepted_evidence",
  "evidence_legal_hold",
  "audit_record",
  "quarantined_media",
];

export function ttlMayDelete(category: VehicleConnectRetentionCategory): boolean {
  return !VC_TTL_FORBIDDEN_CATEGORIES.includes(category);
}

/**
 * Configurable platform retention windows in days. These are PROPOSED operational defaults for
 * short-lived platform data, overridable per environment. They are not legal retention periods.
 * Evidence and audit have no default window here by design.
 */
export const VC_PLATFORM_RETENTION_DEFAULT_DAYS: Readonly<
  Partial<Record<VehicleConnectRetentionCategory, number>>
> = {
  temporary_assistance_request: 7,
  expired_notification_link: 1,
  temporary_location_snapshot: 1,
  incomplete_upload: 2,
  rejected_media: 7,
  derived_preview: 30,
};

export const vehicleConnectAgencyEvidenceRetentionPolicySchema = z.object({
  agencyId: z.string().min(1),
  /** Required. There is no default. */
  retainDays: z.number().int().min(1).max(36500),
  /** Object Lock mode applied to accepted evidence. */
  objectLockMode: z.literal("GOVERNANCE"),
  approvedBy: z.string().min(1),
  approvedAt: z.string().datetime(),
});
export type VehicleConnectAgencyEvidenceRetentionPolicy = z.infer<typeof vehicleConnectAgencyEvidenceRetentionPolicySchema>;

export const vehicleConnectRetentionCandidateSchema = z.object({
  id: z.string().min(1),
  category: z.enum(VC_RETENTION_CATEGORIES),
  createdAt: z.string().datetime(),
  /** Platform-scoped categories omit this; evidence and agency-linked rows carry it. */
  agencyId: z.string().min(1).optional(),
  legalHold: z.boolean().optional(),
  /** Governance/compliance retain-until for the object VERSIONS (ISO). Null/undefined when none. */
  objectLockRetainUntil: z.string().datetime().nullable().optional(),
  /** Object versions to delete explicitly. Required for any S3-backed candidate. */
  versions: z
    .array(z.object({ bucket: z.string().min(3), key: z.string().min(1), versionId: z.string().min(1) }))
    .optional(),
});
export type VehicleConnectRetentionCandidate = z.infer<typeof vehicleConnectRetentionCandidateSchema>;

export type VehicleConnectPurgeSkipReason =
  | "CANDIDATE_INVALID"
  | "LEGAL_HOLD"
  | "OBJECT_LOCK_ACTIVE"
  | "OBJECT_LOCK_UNVERIFIED"
  | "NOT_YET_EXPIRED"
  | "NO_AGENCY_POLICY"
  | "AGENCY_POLICY_MISMATCH"
  | "AUDIT_RECORDS_NOT_PURGEABLE"
  | "CATEGORY_NOT_PURGEABLE"
  | "VERSIONS_MISSING";

export type VehicleConnectPurgeDecision =
  | { action: "delete"; reason: "RETENTION_ELAPSED" }
  | { action: "skip"; reason: VehicleConnectPurgeSkipReason };

export interface VehicleConnectRetentionConfig {
  /** Overrides for platform category windows (days). */
  platformDays?: Readonly<Partial<Record<VehicleConnectRetentionCategory, number>>>;
  /** Explicit per-agency evidence policies. */
  agencyEvidencePolicies?: readonly VehicleConnectAgencyEvidenceRetentionPolicy[];
}

/** Categories that are backed by S3 object versions and therefore need explicit version deletion. */
const S3_BACKED: ReadonlySet<VehicleConnectRetentionCategory> = new Set([
  "incomplete_upload",
  "rejected_media",
  "quarantined_media",
  "accepted_evidence",
  "evidence_legal_hold",
  "derived_preview",
]);

function addDays(iso: string, days: number): number {
  return Date.parse(iso) + days * 86_400_000;
}

/**
 * Pure purge decision. The purge service must still verify live legal-hold and Object Lock
 * state from the object store immediately before deleting (see `ObjectStorePort`).
 */
export function decidePurge(
  rawCandidate: unknown,
  config: VehicleConnectRetentionConfig,
  now: Date = new Date(),
): VehicleConnectPurgeDecision {
  const parsed = vehicleConnectRetentionCandidateSchema.safeParse(rawCandidate);
  if (!parsed.success) return { action: "skip", reason: "CANDIDATE_INVALID" };
  const c = parsed.data;
  const nowMs = now.getTime();

  if (c.legalHold || c.category === "evidence_legal_hold") return { action: "skip", reason: "LEGAL_HOLD" };
  if (c.category === "audit_record") return { action: "skip", reason: "AUDIT_RECORDS_NOT_PURGEABLE" };

  if (c.objectLockRetainUntil) {
    const until = Date.parse(c.objectLockRetainUntil);
    if (Number.isNaN(until) || until > nowMs) return { action: "skip", reason: "OBJECT_LOCK_ACTIVE" };
  }
  if (S3_BACKED.has(c.category) && (!c.versions || c.versions.length === 0)) {
    return { action: "skip", reason: "VERSIONS_MISSING" };
  }

  let days: number | undefined;
  if (c.category === "accepted_evidence") {
    if (!c.agencyId) return { action: "skip", reason: "NO_AGENCY_POLICY" };
    const policy = config.agencyEvidencePolicies?.find((p) => p.agencyId === c.agencyId);
    if (!policy) return { action: "skip", reason: "NO_AGENCY_POLICY" };
    days = policy.retainDays;
  } else if (c.category === "quarantined_media") {
    // Quarantined content is retained for security review; deletion needs an explicit window.
    days = config.platformDays?.quarantined_media;
  } else {
    days = config.platformDays?.[c.category] ?? VC_PLATFORM_RETENTION_DEFAULT_DAYS[c.category];
  }
  if (days === undefined || !Number.isFinite(days) || days <= 0) {
    return { action: "skip", reason: "CATEGORY_NOT_PURGEABLE" };
  }
  if (addDays(c.createdAt, days) > nowMs) return { action: "skip", reason: "NOT_YET_EXPIRED" };
  return { action: "delete", reason: "RETENTION_ELAPSED" };
}
