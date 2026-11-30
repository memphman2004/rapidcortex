/**
 * Layered live exterior camera authorization (Tesla). Twelve independent conditions, evaluated in a fixed
 * order, ALL of which must hold. The first failing layer is reported so operators and audit can see
 * exactly why a request was refused. No layer can substitute for another:
 *
 *   1  Vehicle Connect globally enabled
 *   2  Agency entitlement enabled
 *   3  Tesla manufacturer integration enabled
 *   4  Written Tesla emergency-use authorization recorded
 *   5  Manufacturer live exterior camera capability approved
 *   6  Technical interface independently verified
 *   7  Valid dual-control ManufacturerApprovalRecord
 *   8  Authorized and eligible incident
 *   9  Dispatcher authorization
 *   10 Explicit incident-specific participant consent
 *   11 Valid camera-related OAuth permission (`vehicle_cmds`, only via the unapproved step-up workflow)
 *   12 Supported vehicle hardware and operational status
 *
 * Passing all twelve still does NOT start a stream: no Tesla-supported camera endpoint is mapped, so the
 * operation executor returns INTERFACE_NOT_VERIFIED. Never emulate an undocumented camera endpoint.
 */
import { hasConsent, isIncidentConsentValid } from "../platform/consent.js";
import {
  findActiveManufacturerApproval,
  getCapabilityState,
  type VehicleConnectCapabilityRegistry,
} from "../platform/registry.js";
import { resolveVehicleConnectGate, type VehicleConnectGateContext } from "../platform/flags.js";
import { TESLA_CAMERA_SCOPE } from "./operation-policy.js";

export const CAMERA_AUTHORIZATION_LAYERS = [
  "vehicle_connect_enabled",
  "agency_entitlement",
  "manufacturer_integration_enabled",
  "written_emergency_authorization",
  "capability_approved",
  "technical_interface_verified",
  "dual_control_approval_record",
  "incident_eligible",
  "dispatcher_authorized",
  "participant_incident_consent",
  "camera_oauth_permission",
  "vehicle_supported_and_operational",
] as const;
export type CameraAuthorizationLayer = (typeof CAMERA_AUTHORIZATION_LAYERS)[number];

export interface CameraAuthorizationInput {
  gate: Omit<VehicleConnectGateContext, "manufacturer">;
  incident: {
    incidentId: string;
    agencyId: string;
    status: "open" | "closed" | "cancelled" | string;
    /** Incident type/state is eligible for Vehicle Connect assistance (decided by the incident service). */
    vehicleConnectEligible: boolean;
  } | null;
  dispatcher: {
    userId: string;
    agencyId: string;
    /** Result of the server-side RBAC check (AuthorizationService / Vision authz). */
    authorized: boolean;
  } | null;
  participant: {
    participantId: string;
    /** Platform purpose-consent records (latest per purpose wins). */
    purposeConsentRecords: readonly unknown[];
    /** Incident-bound consent record. */
    incidentConsent: unknown;
  };
  connection: { status: string; scopes: readonly string[] } | null;
  vehicle: {
    vehicleId: string;
    registrationStatus: "active" | string;
    cameraCapable: boolean;
    online: boolean;
  } | null;
  now?: Date;
}

export type CameraAuthorizationResult =
  | { allowed: true }
  | { allowed: false; layer: CameraAuthorizationLayer; layerNumber: number; reason: string };

const CAPABILITY = "liveExteriorVideo" as const;

function deny(layer: CameraAuthorizationLayer, reason: string): CameraAuthorizationResult {
  return { allowed: false, layer, layerNumber: CAMERA_AUTHORIZATION_LAYERS.indexOf(layer) + 1, reason };
}

export function evaluateLiveCameraAuthorization(input: CameraAuthorizationInput): CameraAuthorizationResult {
  const { gate } = input;
  const now = input.now ?? gate.now ?? new Date();
  const flags = gate.flags;
  const registry: VehicleConnectCapabilityRegistry | undefined = gate.registry;
  const approvalBase = {
    manufacturer: "tesla" as const,
    capability: CAPABILITY,
    region: gate.region,
    now,
  };

  // 1. Vehicle Connect globally enabled.
  if (gate.killSwitches?.global) return deny("vehicle_connect_enabled", "global kill switch active");
  if (!flags.VEHICLE_CONNECT_ENABLED) return deny("vehicle_connect_enabled", "VEHICLE_CONNECT_ENABLED is off");
  if (!flags.VEHICLE_CONNECT_LIVE_VIDEO_ENABLED) return deny("vehicle_connect_enabled", "VEHICLE_CONNECT_LIVE_VIDEO_ENABLED is off");

  // 2. Agency entitlement.
  if (!gate.agencyId || gate.agencyEntitled !== true) return deny("agency_entitlement", "agency is not entitled to Vehicle Connect");
  if (gate.killSwitches?.agencies?.[gate.agencyId]) return deny("agency_entitlement", "agency kill switch active");

  // 3. Tesla manufacturer integration enabled.
  if (gate.killSwitches?.manufacturers?.tesla) return deny("manufacturer_integration_enabled", "Tesla kill switch active");
  if (!flags.VEHICLE_CONNECT_TESLA_ENABLED) return deny("manufacturer_integration_enabled", "VEHICLE_CONNECT_TESLA_ENABLED is off");
  if (!flags.TESLA_LIVE_VIDEO_ENABLED) return deny("manufacturer_integration_enabled", "TESLA_LIVE_VIDEO_ENABLED is off");

  // 4. Written Tesla emergency-use authorization recorded (flag AND an active record).
  if (!flags.TESLA_EMERGENCY_USE_APPROVED) return deny("written_emergency_authorization", "TESLA_EMERGENCY_USE_APPROVED is off");
  const anyEmergencyRecord = (["gpsLocation", CAPABILITY] as const).some((c) =>
    findActiveManufacturerApproval(gate.approvalRecords, {
      manufacturer: "tesla",
      capability: c,
      region: gate.region,
      requireEmergencyAuthorization: true,
      now,
    }),
  );
  if (!anyEmergencyRecord) return deny("written_emergency_authorization", "no active written emergency-use authorization on record");

  // 5. Manufacturer camera capability approved (registry state + a record that names the capability).
  if (!registry || getCapabilityState(registry, "tesla", CAPABILITY) !== "available") {
    return deny("capability_approved", "liveExteriorVideo capability is not available in the registry");
  }
  const capabilityRecord = findActiveManufacturerApproval(gate.approvalRecords, {
    ...approvalBase,
    requireEmergencyAuthorization: true,
  });
  if (!capabilityRecord) return deny("capability_approved", "no active approval record names liveExteriorVideo");

  // 6. Technical interface independently verified (flag AND record AND not merely "available").
  if (!flags.TESLA_LIVE_CAMERA_TECHNICALLY_VERIFIED) {
    return deny("technical_interface_verified", "TESLA_LIVE_CAMERA_TECHNICALLY_VERIFIED is off");
  }
  if (capabilityRecord.technicalVerificationStatus !== "verified") {
    return deny("technical_interface_verified", "approval record does not show technical verification");
  }

  // 7. Valid dual-control approval record (distinct approvers, effective, unexpired, unrevoked, verified).
  const dualControlRecord = findActiveManufacturerApproval(gate.approvalRecords, {
    ...approvalBase,
    requireEmergencyAuthorization: true,
    requireTechnicalVerification: true,
  });
  if (!dualControlRecord) return deny("dual_control_approval_record", "no valid dual-control approval record");

  // 8. Authorized and eligible incident (same agency as the verified session).
  const incident = input.incident;
  if (!incident) return deny("incident_eligible", "no incident");
  if (incident.agencyId !== gate.agencyId) return deny("incident_eligible", "incident belongs to a different agency");
  if (incident.status !== "open") return deny("incident_eligible", `incident is ${incident.status}`);
  if (!incident.vehicleConnectEligible) return deny("incident_eligible", "incident is not eligible for Vehicle Connect");

  // 9. Dispatcher authorization.
  const dispatcher = input.dispatcher;
  if (!dispatcher || !dispatcher.authorized) return deny("dispatcher_authorized", "dispatcher is not authorized");
  if (dispatcher.agencyId !== incident.agencyId) return deny("dispatcher_authorized", "dispatcher agency does not match incident agency");

  // 10. Explicit incident-specific participant consent (purpose consent AND incident-bound record).
  const p = input.participant;
  if (!hasConsent(p.purposeConsentRecords, p.participantId, "live_video_sharing")) {
    return deny("participant_incident_consent", "participant has not granted (or has revoked) live video sharing consent");
  }
  if (!hasConsent(p.purposeConsentRecords, p.participantId, "manufacturer_data_access")) {
    return deny("participant_incident_consent", "participant has not granted (or has revoked) manufacturer data access consent");
  }
  if (
    !isIncidentConsentValid(p.incidentConsent, {
      participantId: p.participantId,
      incidentId: incident.incidentId,
      capability: CAPABILITY,
      now,
    })
  ) {
    return deny("participant_incident_consent", "no valid, unexpired consent for this incident and capability");
  }

  // 11. Valid camera-related OAuth permission.
  const conn = input.connection;
  if (!conn || conn.status !== "active") return deny("camera_oauth_permission", "no active manufacturer connection");
  if (!conn.scopes.includes(TESLA_CAMERA_SCOPE)) {
    return deny("camera_oauth_permission", "connection does not hold the camera permission (step-up workflow not approved)");
  }

  // 12. Supported vehicle hardware and operational status.
  const v = input.vehicle;
  if (!v) return deny("vehicle_supported_and_operational", "no vehicle");
  if (v.registrationStatus !== "active") return deny("vehicle_supported_and_operational", "vehicle registration is not active");
  if (!v.cameraCapable) return deny("vehicle_supported_and_operational", "vehicle hardware does not support camera sharing");
  if (!v.online) return deny("vehicle_supported_and_operational", "vehicle is not online");

  // Backstop: the single authoritative gate must agree (also enforces production-approval rules).
  const backstop = resolveVehicleConnectGate("tesla_live_video", { ...gate, manufacturer: "tesla", now });
  if (!backstop.allowed) return deny("vehicle_connect_enabled", `gate backstop denied: ${backstop.deniedBy}`);

  return { allowed: true };
}
