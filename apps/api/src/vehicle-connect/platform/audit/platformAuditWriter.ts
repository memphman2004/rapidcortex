/**
 * Platform audit writer. Redaction is applied by `buildPlatformAuditEvent`. An audit failure must never abort
 * business logic: failures are caught and logged as structured warnings containing NO event payload.
 */
import {
  buildPlatformAuditEvent,
  toAgencyAuditProjection,
  type VehicleConnectPlatformAuditEvent,
  type VehicleConnectPlatformAuditEventType,
} from "rapid-cortex-shared/vehicle-connect/platform";
import type { AgencyAuditPort, AuditSinkPort, Clock } from "../ports.js";
import { systemClock } from "../ports.js";

export interface PlatformAuditWriterDeps {
  platformSink: AuditSinkPort;
  /** Optional agency-scoped sink. Receives only the correlation-id projection. */
  agencySink?: AgencyAuditPort;
  clock?: Clock;
  warn?: (message: string, fields: Record<string, string>) => void;
}

export interface RecordAuditParams {
  eventType: VehicleConnectPlatformAuditEventType;
  actor: VehicleConnectPlatformAuditEvent["actor"];
  outcome: VehicleConnectPlatformAuditEvent["outcome"];
  correlationId?: string;
  agencyId?: string;
  details?: Record<string, unknown>;
}

export interface PlatformAuditWriter {
  record(params: RecordAuditParams): Promise<VehicleConnectPlatformAuditEvent | null>;
}

const defaultWarn = (message: string, fields: Record<string, string>) => console.warn(JSON.stringify({ msg: message, ...fields }));

export function createPlatformAuditWriter(deps: PlatformAuditWriterDeps): PlatformAuditWriter {
  const clock = deps.clock ?? systemClock;
  const warn = deps.warn ?? defaultWarn;
  return {
    async record(params) {
      let event: VehicleConnectPlatformAuditEvent;
      try {
        event = buildPlatformAuditEvent({ ...params, now: clock.now() });
      } catch (err) {
        warn("vehicle_connect_audit_build_failed", { eventType: params.eventType, error: err instanceof Error ? err.name : "unknown" });
        return null;
      }
      try {
        await deps.platformSink.put(event);
      } catch (err) {
        warn("vehicle_connect_audit_platform_write_failed", { eventType: event.eventType, correlationId: event.correlationId, error: err instanceof Error ? err.name : "unknown" });
      }
      const projection = toAgencyAuditProjection(event);
      if (projection && deps.agencySink) {
        try {
          await deps.agencySink.put(projection);
        } catch (err) {
          warn("vehicle_connect_audit_agency_write_failed", { eventType: event.eventType, correlationId: event.correlationId, error: err instanceof Error ? err.name : "unknown" });
        }
      }
      return event;
    },
  };
}
