/**
 * Manufacturer capability registry and dual-control approval records.
 *
 * A registry state or a feature flag is NEVER evidence of manufacturer or legal approval.
 * Emergency manufacturer operations additionally require an active
 * `VehicleConnectManufacturerApprovalRecord` (dual control, effective, unexpired, unrevoked,
 * technically verified, documented). This file is the single authoritative definition of that record.
 *
 * Records NEVER contain manufacturer credentials. The schema is strict (unknown keys are rejected) and
 * every free-text field is scanned for credential-shaped content.
 */
import { z } from "zod";

export const VC_MANUFACTURERS = ["tesla", "mock", "manual"] as const;
export type VehicleConnectManufacturer = (typeof VC_MANUFACTURERS)[number];
export const vehicleConnectManufacturerSchema = z.enum(VC_MANUFACTURERS);

export const VC_CAPABILITIES = [
  "accountLinking",
  "vehicleDiscovery",
  "gpsLocation",
  "parkedStatus",
  "fleetTelemetry",
  "liveExteriorVideo",
  "recordedVideoRetrieval",
  "multipleCameraAngles",
  "nativeVehicleNotifications",
  "manufacturerAppNotifications",
] as const;
export type VehicleConnectCapability = (typeof VC_CAPABILITIES)[number];
export const vehicleConnectCapabilitySchema = z.enum(VC_CAPABILITIES);

export const VC_CAPABILITY_STATES = [
  "unsupported",
  "pending_investigation",
  "pending_manufacturer_approval",
  "development",
  "testing",
  "available",
  "temporarily_unavailable",
  "disabled",
] as const;
export type VehicleConnectCapabilityState = (typeof VC_CAPABILITY_STATES)[number];
export const vehicleConnectCapabilityStateSchema = z.enum(VC_CAPABILITY_STATES);

export type VehicleConnectCapabilityRegistry = Readonly<
  Record<VehicleConnectManufacturer, Readonly<Partial<Record<VehicleConnectCapability, VehicleConnectCapabilityState>>>>
>;

/**
 * Default registry. Tesla has NO `available` capability: nothing is approved or verified.
 * Changing a state to `available` is a reviewed code/config change that must reference an approval record.
 */
export const DEFAULT_CAPABILITY_REGISTRY: VehicleConnectCapabilityRegistry = {
  tesla: {
    accountLinking: "pending_investigation",
    vehicleDiscovery: "pending_investigation",
    gpsLocation: "pending_manufacturer_approval",
    parkedStatus: "pending_investigation",
    fleetTelemetry: "pending_manufacturer_approval",
    liveExteriorVideo: "unsupported",
    recordedVideoRetrieval: "unsupported",
    multipleCameraAngles: "unsupported",
    nativeVehicleNotifications: "pending_investigation",
    manufacturerAppNotifications: "pending_investigation",
  },
  mock: Object.fromEntries(VC_CAPABILITIES.map((c) => [c, "testing" as const])) as Partial<
    Record<VehicleConnectCapability, VehicleConnectCapabilityState>
  >,
  manual: {
    recordedVideoRetrieval: "available",
  },
};

export function getCapabilityState(
  registry: VehicleConnectCapabilityRegistry,
  manufacturer: VehicleConnectManufacturer,
  capability: VehicleConnectCapability,
): VehicleConnectCapabilityState {
  return registry[manufacturer]?.[capability] ?? "unsupported";
}

// ---------------------------------------------------------------------------------------------
// Credential-shaped content detection (records must never carry manufacturer credentials)
// ---------------------------------------------------------------------------------------------

const CREDENTIAL_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/, // JWT-like
  /\bBearer\s+[A-Za-z0-9._~+/-]{16,}/i,
  /\bAKIA[0-9A-Z]{16}\b/, // AWS access key id
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}/, // payment-style secret keys
  /\b(?:NA|EU|CN)_[A-Za-z0-9]{30,}\b/, // Tesla-style refresh token prefix
  /\b[A-Za-z0-9]{40,}\b/, // long unbroken alphanumeric run (opaque token / key blob)
  /\b(?:client[_-]?secret|refresh[_-]?token|access[_-]?token|password|api[_-]?key)\s*[:=]/i,
];

/** True if the text looks like a credential, token or key. Used on every free-text approval field. */
export function looksLikeCredential(value: string): boolean {
  return CREDENTIAL_PATTERNS.some((re) => re.test(value));
}

const safeText = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((v) => !looksLikeCredential(v), "must not contain credentials, tokens or key material");

// ---------------------------------------------------------------------------------------------
// ManufacturerApprovalRecord
// ---------------------------------------------------------------------------------------------

export const VC_TECHNICAL_VERIFICATION_STATUSES = ["not_verified", "in_progress", "verified", "failed"] as const;
export type VehicleConnectTechnicalVerificationStatus = (typeof VC_TECHNICAL_VERIFICATION_STATUSES)[number];

export const VC_APPROVAL_HISTORY_ACTIONS = [
  "proposed",
  "second_approved",
  "revoked",
  "expired",
  "sessions_terminated",
] as const;

export const vehicleConnectApprovalHistoryEntrySchema = z
  .object({
    at: z.string().datetime(),
    actor: z.string().trim().min(1).max(128),
    action: z.enum(VC_APPROVAL_HISTORY_ACTIONS),
    note: safeText(1, 256).optional(),
  })
  .strict();
export type VehicleConnectApprovalHistoryEntry = z.infer<typeof vehicleConnectApprovalHistoryEntrySchema>;

const isoDate = z.string().datetime();
const principalId = z.string().trim().min(1).max(128);

/** Fields shared by a proposal (one approver) and a fully approved record (two approvers). */
const approvalCoreShape = {
  approvalId: z.string().trim().min(1).max(128),
  manufacturer: vehicleConnectManufacturerSchema,
  capabilities: z.array(vehicleConnectCapabilitySchema).min(1),
  /** Approved geographic regions (e.g. "US", "NA"). "*" means every region. */
  regions: z.array(z.string().trim().min(1).max(32)).min(1),
  /** Approved use case(s), free text from the written authorization, e.g. "emergency exterior camera sharing". */
  useCases: z.array(safeText(3, 256)).min(1),
  emergencyUseAuthorized: z.boolean(),
  /** Manufacturer written-authorization reference / contract identifier. */
  agreementRef: safeText(3, 256),
  /** Hex SHA-256 of the signed authorization document (integrity reference; not a credential). */
  agreementSha256: z.string().regex(/^[a-f0-9]{64}$/i, "agreementSha256 must be 64 hex characters"),
  /** Supporting documentation reference (document id / storage key); never the document contents. */
  documentationRef: safeText(3, 256),
  /** Authorization effective date. */
  effectiveAt: isoDate,
  /** Authorization expiration date, if the manufacturer's authorization expires. */
  expiresAt: isoDate.nullable().optional(),
  technicalVerificationStatus: z.enum(VC_TECHNICAL_VERIFICATION_STATUSES),
  technicalVerificationRef: safeText(3, 256).nullable().optional(),
} as const;

export const vehicleConnectManufacturerApprovalRecordSchema = z
  .object({
    ...approvalCoreShape,
    /** First approving administrator and when they approved. */
    approvedBy: principalId,
    approvedAt: isoDate,
    /** Second approving administrator and when they approved. */
    secondApprover: principalId,
    secondApprovedAt: isoDate,
    revokedAt: isoDate.nullable().optional(),
    revokedBy: principalId.nullable().optional(),
    revokedReason: safeText(3, 512).nullable().optional(),
    /** Append-only audit history (bounded). The authoritative audit trail is the platform audit table. */
    history: z.array(vehicleConnectApprovalHistoryEntrySchema).max(100).default([]),
  })
  .strict()
  .superRefine((r, ctx) => {
    if (r.approvedBy === r.secondApprover) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["secondApprover"], message: "dual control requires two distinct approvers" });
    }
    const first = Date.parse(r.approvedAt);
    const second = Date.parse(r.secondApprovedAt);
    if (!Number.isNaN(first) && !Number.isNaN(second) && second < first) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["secondApprovedAt"], message: "second approval cannot precede the first" });
    }
    if (r.expiresAt && Date.parse(r.expiresAt) <= Date.parse(r.effectiveAt)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["expiresAt"], message: "expiresAt must be after effectiveAt" });
    }
    if (r.technicalVerificationStatus === "verified" && !r.technicalVerificationRef) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["technicalVerificationRef"], message: "a verified status requires a technical verification reference" });
    }
    if (r.revokedAt && !r.revokedReason) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["revokedReason"], message: "a revocation reason is required" });
    }
    if (r.revokedAt && !r.revokedBy) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["revokedBy"], message: "revokedBy is required when revoked" });
    }
  });
export type VehicleConnectManufacturerApprovalRecord = z.infer<typeof vehicleConnectManufacturerApprovalRecordSchema>;

/** A first approval awaiting a second, distinct administrator. Never usable for authorization. */
export const vehicleConnectManufacturerApprovalProposalSchema = z
  .object({
    ...approvalCoreShape,
    proposedBy: principalId,
    proposedAt: isoDate,
    history: z.array(vehicleConnectApprovalHistoryEntrySchema).max(100).default([]),
  })
  .strict();
export type VehicleConnectManufacturerApprovalProposal = z.infer<typeof vehicleConnectManufacturerApprovalProposalSchema>;

export type VehicleConnectApprovalStatus =
  | "active"
  | "not_yet_effective"
  | "expired"
  | "revoked"
  | "technically_unverified"
  | "invalid";

/**
 * Evaluates one stored record at `now`. Anything that does not parse is `invalid`. Order matters:
 * revocation wins over expiry, which wins over effectiveness.
 */
export function evaluateApprovalStatus(
  candidate: unknown,
  now: Date = new Date(),
  opts: { requireTechnicalVerification?: boolean } = {},
): { status: VehicleConnectApprovalStatus; record?: VehicleConnectManufacturerApprovalRecord } {
  const parsed = vehicleConnectManufacturerApprovalRecordSchema.safeParse(candidate);
  if (!parsed.success) return { status: "invalid" };
  const r = parsed.data;
  const nowMs = now.getTime();
  if (r.revokedAt) return { status: "revoked", record: r };
  if (r.expiresAt) {
    const exp = Date.parse(r.expiresAt);
    if (Number.isNaN(exp) || exp <= nowMs) return { status: "expired", record: r };
  }
  const effective = Date.parse(r.effectiveAt);
  const first = Date.parse(r.approvedAt);
  const second = Date.parse(r.secondApprovedAt);
  if ([effective, first, second].some(Number.isNaN)) return { status: "invalid", record: r };
  if (effective > nowMs || first > nowMs || second > nowMs) return { status: "not_yet_effective", record: r };
  if (opts.requireTechnicalVerification && r.technicalVerificationStatus !== "verified") {
    return { status: "technically_unverified", record: r };
  }
  return { status: "active", record: r };
}

export function hasActiveManufacturerApproval(
  records: readonly unknown[] | undefined,
  params: {
    manufacturer: VehicleConnectManufacturer;
    capability: VehicleConnectCapability;
    region?: string;
    requireEmergencyAuthorization: boolean;
    /** Require the record's technical verification status to be `verified`. */
    requireTechnicalVerification?: boolean;
    now?: Date;
  },
): boolean {
  return findActiveManufacturerApproval(records, params) !== undefined;
}

/** Returns the first record that authorizes `params`, or undefined. */
export function findActiveManufacturerApproval(
  records: readonly unknown[] | undefined,
  params: {
    manufacturer: VehicleConnectManufacturer;
    capability: VehicleConnectCapability;
    region?: string;
    requireEmergencyAuthorization: boolean;
    requireTechnicalVerification?: boolean;
    now?: Date;
  },
): VehicleConnectManufacturerApprovalRecord | undefined {
  if (!records?.length) return undefined;
  const now = params.now ?? new Date();
  for (const candidate of records) {
    const { status, record } = evaluateApprovalStatus(candidate, now, {
      requireTechnicalVerification: params.requireTechnicalVerification,
    });
    if (status !== "active" || !record) continue;
    if (record.manufacturer !== params.manufacturer) continue;
    if (params.requireEmergencyAuthorization && !record.emergencyUseAuthorized) continue;
    if (!record.capabilities.includes(params.capability)) continue;
    if (params.region && !record.regions.includes(params.region) && !record.regions.includes("*")) continue;
    return record;
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// Who may grant manufacturer-level authorization
// ---------------------------------------------------------------------------------------------

/**
 * Roles allowed to propose, second-approve, or revoke a ManufacturerApprovalRecord. Manufacturer-level
 * authorization is a platform decision: agency administrators (agencyadmin, agencyit, ...) and every
 * product-vertical role are intentionally absent. Roles are canonical `custom:role` strings.
 */
export const VC_MANUFACTURER_APPROVER_ROLES: readonly string[] = ["rcsuperadmin", "rcadmin"];

export function isManufacturerApproverRole(role: string | undefined | null): boolean {
  return typeof role === "string" && VC_MANUFACTURER_APPROVER_ROLES.includes(role);
}
