/**
 * Audited administrative flag changes. Vehicle Connect flags are deployment configuration, so a change is
 * recorded as a diff (flag names and before/after booleans only; never environment values or secrets).
 *
 * A flag change can never grant authorization by itself: gates additionally require manufacturer approval,
 * participant consent, registry state and stage rules. This helper only creates the audit trail and refuses
 * actors that are not platform approvers.
 */
import {
  VC_PLATFORM_AUDIT_EVENT_TYPES,
  diffFlags,
  isManufacturerApproverRole,
  type VehicleConnectFlags,
} from "rapid-cortex-shared/vehicle-connect/platform";
import type { PlatformAuditWriter } from "../audit/platformAuditWriter.js";
import type { ApprovalActor } from "./manufacturerApprovalService.js";

export class FlagChangeError extends Error {
  constructor(readonly code: "FORBIDDEN" | "REASON_REQUIRED" | "NO_CHANGE") {
    super(`Flag change refused: ${code}`);
    this.name = "FlagChangeError";
  }
}

export async function recordFeatureFlagChange(
  deps: { audit: PlatformAuditWriter },
  params: { actor: ApprovalActor; before: VehicleConnectFlags; after: VehicleConnectFlags; reason: string },
): Promise<{ changed: Array<{ flag: string; from: boolean; to: boolean }> }> {
  if (!params.actor?.userId?.trim() || !isManufacturerApproverRole(params.actor.role)) throw new FlagChangeError("FORBIDDEN");
  const reason = params.reason?.trim();
  if (!reason || reason.length < 3) throw new FlagChangeError("REASON_REQUIRED");
  const changed = diffFlags(params.before, params.after);
  if (changed.length === 0) throw new FlagChangeError("NO_CHANGE");
  await deps.audit.record({
    eventType: VC_PLATFORM_AUDIT_EVENT_TYPES.FEATURE_FLAG_CHANGED,
    actor: { type: "admin", id: params.actor.userId },
    outcome: "success",
    details: { changed, reason: reason.slice(0, 256) },
  });
  return { changed };
}
