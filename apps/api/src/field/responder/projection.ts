import type {
  Incident,
  ResponderAssignment,
  ResponderIncidentProjection,
  ResponderPreArrivalStatus,
} from "rapid-cortex-shared";
import { deriveMobileIncidentCode } from "rapid-cortex-shared";
import { env } from "../../lib/env.js";
import { PreArrivalSessionStore } from "../../pre-arrival/session-store.js";
import { IncidentTimelineRepository } from "../../repositories/incidentTimelineRepository.js";
import type { VerifiedResponderPrincipal } from "./authz.js";

const preArrivalStore = new PreArrivalSessionStore();
const timelineRepo = new IncidentTimelineRepository();

const INTERNAL_NOTE_MARKERS = ["[QA]", "[COACHING]", "[INTERNAL]", "[ADMIN]", "[CJI]"];

function isDispatcherApprovedNote(content: string): boolean {
  const upper = content.toUpperCase();
  return !INTERNAL_NOTE_MARKERS.some((marker) => upper.includes(marker));
}

export class ResponderProjectionService {
  /**
   * Builds a strictly minimized responder incident projection.
   *
   * Default authorized fields:
   * - Incident ID & number, type & priority, location, dispatcher-approved notes,
   *   assigned units, safety alerts, assignment status/history, Pre-Arrival iQ status.
   *
   * Sensitive fields omitted unless explicitly granted:
   * - Caller identity (`responder.caller.identity.view`)
   * - Caller phone (`responder.caller.contact.view`)
   * - Caller live location (`responder.caller.location.live.view`)
   * - Internal QA/coaching notes & CJI are never included on this projection.
   */
  async buildIncidentProjection(params: {
    principal: VerifiedResponderPrincipal;
    incident: Incident;
    assignments: readonly ResponderAssignment[];
  }): Promise<ResponderIncidentProjection> {
    const { principal, incident, assignments } = params;
    const myUnitId = principal.membership?.assignedUnitId;

    const preArrival = await this.loadPreArrivalStatus(incident.incidentId, principal.agencyId);
    const dispatcherNotes = await this.loadApprovedDispatcherNotes(
      incident,
      assignments,
    );

    const safetyAlerts = this.extractOperationalSafetyAlerts(incident);

    const incRecord = incident as unknown as Record<string, unknown>;
    const incidentNumber =
      typeof incRecord.cadIncidentNumber === "string"
        ? incRecord.cadIncidentNumber
        : typeof incRecord.incidentNumber === "string"
          ? incRecord.incidentNumber
          : undefined;

    const priority =
      incident.cadPriority != null
        ? String(incident.cadPriority)
        : String(incident.urgency ?? "moderate");

    const incidentType =
      incident.cadNatureCode != null
        ? String(incident.cadNatureCode)
        : String(incident.category ?? incident.title ?? "Incident");

    const lat =
      typeof incRecord.callerLatitude === "number"
        ? incRecord.callerLatitude
        : typeof incRecord.latitude === "number"
          ? incRecord.latitude
          : undefined;
    const lng =
      typeof incRecord.callerLongitude === "number"
        ? incRecord.callerLongitude
        : typeof incRecord.longitude === "number"
          ? incRecord.longitude
          : undefined;

    const projection: ResponderIncidentProjection = {
      incidentId: incident.incidentId,
      mobileCode: deriveMobileIncidentCode(incident.incidentId),
      incidentNumber,
      incidentType,
      priority,
      status: incident.status,
      location: {
        addressLine: incident.cadLocation ?? incident.callerAddressLine ?? null,
        crossStreets:
          typeof incRecord.crossStreets === "string" ? incRecord.crossStreets : undefined,
        building: typeof incRecord.building === "string" ? incRecord.building : undefined,
        floor: typeof incRecord.floor === "string" ? incRecord.floor : undefined,
        latitude: lat,
        longitude: lng,
      },
      dispatcherNotes,
      safetyAlerts,
      assignedUnits: assignments.map((a) => ({
        assignmentId: a.assignmentId,
        unitId: a.unitId,
        callSign: a.callSign,
        confirmedState: a.confirmedState,
        requestedState: a.requestedState,
        cadReportedStatus: a.cadReportedStatus,
        authorityScope: a.authorityScope,
        cadSyncState: a.cadSyncState,
        isCurrentUserUnit:
          a.assignedUserIds.includes(principal.user.userId) ||
          (Boolean(myUnitId) && a.unitId === myUnitId),
        updatedAt: a.updatedAt,
      })),
      preArrival,
      authorityMode: principal.agencyConfig.authorityMode,
      updatedAt: incident.updatedAt,
    };

    if (principal.effectivePermissions.has("responder.caller.identity.view")) {
      const callerName =
        typeof incRecord.callerName === "string" ? incRecord.callerName : null;
      projection.callerIdentity = { name: callerName };
    }

    if (principal.effectivePermissions.has("responder.caller.contact.view")) {
      const callbackPhone =
        typeof incRecord.callerPhone === "string"
          ? incRecord.callerPhone
          : typeof incRecord.callbackNumber === "string"
            ? incRecord.callbackNumber
            : null;
      projection.callerContact = { callbackPhone };
    }

    if (
      principal.effectivePermissions.has("responder.caller.location.live.view") &&
      typeof lat === "number" &&
      typeof lng === "number"
    ) {
      projection.callerLiveLocation = {
        latitude: lat,
        longitude: lng,
        accuracyMeters:
          typeof incRecord.callerLocationAccuracyMeters === "number"
            ? incRecord.callerLocationAccuracyMeters
            : undefined,
        updatedAt:
          typeof incRecord.callerLocationUpdatedAt === "string"
            ? incRecord.callerLocationUpdatedAt
            : incident.updatedAt,
      };
    }

    return projection;
  }

  private extractOperationalSafetyAlerts(incident: Incident): string[] {
    const alerts: string[] = [];
    if (incident.escalationFlag) {
      alerts.push("Escalation flagged by dispatch");
    }
    const raw = incident as unknown as Record<string, unknown>;
    if (Array.isArray(raw.cadAlerts)) {
      for (const a of raw.cadAlerts) {
        if (typeof a === "string" && a.trim()) {
          alerts.push(a.trim());
        } else if (a && typeof a === "object" && typeof (a as { label?: unknown }).label === "string") {
          alerts.push(String((a as { label: string }).label));
        }
      }
    }
    if (Array.isArray(raw.premiseFlags)) {
      for (const flag of raw.premiseFlags) {
        if (typeof flag === "string" && flag.trim()) {
          alerts.push(flag.trim());
        }
      }
    }
    return alerts.slice(0, 20);
  }

  private async loadApprovedDispatcherNotes(
    incident: Incident,
    assignments: readonly ResponderAssignment[],
  ): Promise<
    Array<{ noteId: string; text: string; createdAt: string; authorLabel?: string }>
  > {
    const notes: Array<{
      noteId: string;
      text: string;
      createdAt: string;
      authorLabel?: string;
    }> = [];

    for (const a of assignments) {
      if (a.dispatcherNote?.trim() && isDispatcherApprovedNote(a.dispatcherNote)) {
        notes.push({
          noteId: `assign-note-${a.assignmentId}`,
          text: a.dispatcherNote.trim(),
          createdAt: a.offeredAt,
          authorLabel: "Dispatch",
        });
      }
    }

    if (env.incidentTimelineTable?.trim()) {
      try {
        const events = await timelineRepo.listByIncident(incident.incidentId, 40);
        for (const ev of events) {
          const rec = ev as unknown as Record<string, unknown>;
          if (rec.agencyId && rec.agencyId !== incident.agencyId) continue;
          const content =
            typeof rec.content === "string"
              ? rec.content
              : typeof rec.summary === "string"
                ? rec.summary
                : "";
          if (!content.trim() || !isDispatcherApprovedNote(content)) continue;
          notes.push({
            noteId: String(rec.eventId ?? rec.id ?? notes.length),
            text: content.trim(),
            createdAt: String(rec.createdAt ?? incident.updatedAt),
            authorLabel: typeof rec.actorRole === "string" ? rec.actorRole : "Dispatch",
          });
        }
      } catch {
        // Timeline lookup is non-fatal; assignment notes still return.
      }
    }

    return notes.slice(0, 30);
  }

  async loadPreArrivalStatus(
    incidentId: string,
    agencyId: string,
  ): Promise<ResponderPreArrivalStatus> {
    if (!env.preArrivalSessionsTable?.trim()) {
      return {
        active: false,
        smsDelivered: false,
        callerTrackingResponder: false,
        instructionsSentCount: 0,
        callerReplyCount: 0,
      };
    }

    try {
      const session = await preArrivalStore.getActiveByIncident(incidentId, agencyId);
      if (!session) {
        return {
          active: false,
          smsDelivered: false,
          callerTrackingResponder: false,
          instructionsSentCount: 0,
          callerReplyCount: 0,
        };
      }
      const raw = session as unknown as Record<string, unknown>;
      const smsDelivered =
        Boolean(raw.smsDeliveredAt) ||
        raw.smsStatus === "delivered" ||
        raw.smsStatus === "sent" ||
        session.status === "active";
      const callerTrackingResponder =
        Boolean(raw.callerOpenedAt) ||
        Boolean(raw.trackingActive) ||
        session.status === "active";
      const instructionsSentCount = Array.isArray(raw.instructionsSent)
        ? raw.instructionsSent.length
        : typeof raw.instructionsSentCount === "number"
          ? raw.instructionsSentCount
          : 0;
      const callerReplyCount = typeof raw.callerReplyCount === "number" ? raw.callerReplyCount : 0;
      const etaMinutes =
        typeof raw.latestEtaMinutes === "number" ? raw.latestEtaMinutes : undefined;

      return {
        active: true,
        sessionStatus: session.status,
        smsDelivered,
        callerTrackingResponder,
        instructionsSentCount,
        callerReplyCount,
        etaMinutes,
        updatedAt:
          typeof raw.updatedAt === "string"
            ? raw.updatedAt
            : typeof raw.createdAt === "string"
              ? raw.createdAt
              : undefined,
      };
    } catch {
      return {
        active: false,
        smsDelivered: false,
        callerTrackingResponder: false,
        instructionsSentCount: 0,
        callerReplyCount: 0,
      };
    }
  }
}

export const responderProjectionService = new ResponderProjectionService();
