/**
 * Manufacturer capability registry and dual-control approval records (Phase 1).
 *
 * A registry state or a feature flag is NEVER evidence of manufacturer or legal approval.
 * Emergency manufacturer operations additionally require an active `VcManufacturerApprovalRecord`.
 */
import { z } from "zod";

export const VC_MANUFACTURERS = ["tesla", "mock", "manual"] as const;
export type VcManufacturer = (typeof VC_MANUFACTURERS)[number];
export const vcManufacturerSchema = z.enum(VC_MANUFACTURERS);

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
export type VcCapability = (typeof VC_CAPABILITIES)[number];
export const vcCapabilitySchema = z.enum(VC_CAPABILITIES);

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
export type VcCapabilityState = (typeof VC_CAPABILITY_STATES)[number];

export type VcCapabilityRegistry = Readonly<
  Record<VcManufacturer, Readonly<Partial<Record<VcCapability, VcCapabilityState>>>>
>;

/**
 * Default registry. Tesla has NO `available` capability: nothing is approved or verified.
 * Changing a state to `available` is a reviewed code/config change that must reference an approval record.
 */
export const DEFAULT_CAPABILITY_REGISTRY: VcCapabilityRegistry = {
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
    Record<VcCapability, VcCapabilityState>
  >,
  manual: {
    recordedVideoRetrieval: "available",
  },
};

export function getCapabilityState(
  registry: VcCapabilityRegistry,
  manufacturer: VcManufacturer,
  capability: VcCapability,
): VcCapabilityState {
  return registry[manufacturer]?.[capability] ?? "unsupported";
}

/** Dual-control manufacturer approval record, validated independently of any feature flag. */
export const vcManufacturerApprovalRecordSchema = z
  .object({
    approvalId: z.string().trim().min(1).max(128),
    manufacturer: vcManufacturerSchema,
    capabilities: z.array(vcCapabilitySchema).min(1),
    regions: z.array(z.string().trim().min(1).max(32)).min(1),
    emergencyUseAuthorized: z.boolean(),
    agreementRef: z.string().trim().min(3).max(256),
    agreementSha256: z.string().regex(/^[a-f0-9]{64}$/i),
    approvedBy: z.string().trim().min(1).max(128),
    secondApprover: z.string().trim().min(1).max(128),
    approvedAt: z.string().datetime(),
    expiresAt: z.string().datetime().nullable().optional(),
    revokedAt: z.string().datetime().nullable().optional(),
  })
  .refine((r) => r.approvedBy !== r.secondApprover, {
    message: "dual control requires two distinct approvers",
    path: ["secondApprover"],
  });
export type VcManufacturerApprovalRecord = z.infer<typeof vcManufacturerApprovalRecordSchema>;

export function hasActiveManufacturerApproval(
  records: readonly unknown[] | undefined,
  params: {
    manufacturer: VcManufacturer;
    capability: VcCapability;
    region?: string;
    requireEmergencyAuthorization: boolean;
    now?: Date;
  },
): boolean {
  if (!records?.length) return false;
  const nowMs = (params.now ?? new Date()).getTime();
  return records.some((candidate) => {
    const parsed = vcManufacturerApprovalRecordSchema.safeParse(candidate);
    if (!parsed.success) return false;
    const r = parsed.data;
    if (r.manufacturer !== params.manufacturer || r.revokedAt) return false;
    if (params.requireEmergencyAuthorization && !r.emergencyUseAuthorized) return false;
    if (!r.capabilities.includes(params.capability)) return false;
    if (params.region && !r.regions.includes(params.region) && !r.regions.includes("*")) return false;
    const approvedMs = Date.parse(r.approvedAt);
    if (Number.isNaN(approvedMs) || approvedMs > nowMs) return false;
    if (r.expiresAt) {
      const exp = Date.parse(r.expiresAt);
      if (Number.isNaN(exp) || exp <= nowMs) return false;
    }
    return true;
  });
}
