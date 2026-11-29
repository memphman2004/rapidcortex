import type { Incident, ResponderAssignment, ResponderIncidentSummary } from "rapid-cortex-shared";
import { deriveMobileIncidentCode, parseMobileIncidentCode } from "rapid-cortex-shared";
import { IncidentRepository } from "../../repositories/incidentRepository.js";
import { responderOpsRepository } from "../../repositories/responderOpsRepository.js";
import type { VerifiedResponderPrincipal } from "./authz.js";

/** How many of the agency's newest incidents are considered by the picker / code lookup. */
export const INCIDENT_DIRECTORY_SCAN_LIMIT = 200;
/** Maximum rows returned to the app. */
export const INCIDENT_DIRECTORY_PAGE_SIZE = 50;

const OFFERABLE_STATUSES: ReadonlySet<string> = new Set(["active", "in_progress"]);

const PRIORITY_RANK: Record<string, number> = {
  P1: 0,
  CRITICAL: 0,
  P2: 1,
  HIGH: 1,
  P3: 2,
  MODERATE: 2,
  P4: 3,
  LOW: 3,
};

/** Thrown when a typed mobile code matches more than one incident in the agency. */
export class AmbiguousMobileCodeError extends Error {
  readonly statusCode = 409;
  readonly errorCode = "AMBIGUOUS_MOBILE_CODE";
  constructor(readonly mobileCode: string) {
    super(`Mobile code ${mobileCode} matches more than one incident. Pick the incident from the list instead.`);
    this.name = "AmbiguousMobileCodeError";
  }
}

function priorityRank(priority: string): number {
  return PRIORITY_RANK[priority.trim().toUpperCase()] ?? 4;
}

/** Live (offerable) incidents only — never demo/scenario incidents or dispatch-blocked records. */
export function isOfferableIncident(incident: Incident): boolean {
  if (!OFFERABLE_STATUSES.has(String(incident.status))) return false;
  const raw = incident as unknown as Record<string, unknown>;
  if (raw.isDemoIncident === true || raw.dispatchBlocked === true) return false;
  return true;
}

export function toIncidentSummary(
  incident: Incident,
  assignedUnitCount: number,
): ResponderIncidentSummary {
  const raw = incident as unknown as Record<string, unknown>;
  const incidentNumber =
    typeof raw.cadIncidentNumber === "string"
      ? raw.cadIncidentNumber
      : typeof raw.incidentNumber === "string"
        ? raw.incidentNumber
        : undefined;
  return {
    incidentId: incident.incidentId,
    mobileCode: deriveMobileIncidentCode(incident.incidentId),
    ...(incidentNumber ? { incidentNumber } : {}),
    incidentType:
      incident.cadNatureCode != null
        ? String(incident.cadNatureCode)
        : String(incident.category ?? incident.title ?? "Incident"),
    priority:
      incident.cadPriority != null
        ? String(incident.cadPriority)
        : String(incident.urgency ?? "moderate"),
    status: String(incident.status),
    addressLine: incident.cadLocation ?? incident.callerAddressLine ?? null,
    assignedUnitCount,
    createdAt: incident.createdAt,
    updatedAt: incident.updatedAt,
  };
}

export class ResponderIncidentDirectory {
  constructor(private readonly incidentRepo = new IncidentRepository()) {}

  /** Agency-scoped by the `agencyId-createdAt-index` key condition (newest first). */
  private async loadAgencyIncidents(agencyId: string): Promise<Incident[]> {
    const rows = await this.incidentRepo.listByAgencyWithLimit(agencyId, INCIDENT_DIRECTORY_SCAN_LIMIT);
    // Defense in depth: never surface a row from another tenant.
    return rows.filter((row) => row.agencyId === agencyId);
  }

  /**
   * Active incidents for the offer picker, most urgent first, then newest first.
   * Includes how many units are already assigned so a supervisor can spot uncovered calls.
   */
  async listOfferable(principal: VerifiedResponderPrincipal): Promise<ResponderIncidentSummary[]> {
    const incidents = (await this.loadAgencyIncidents(principal.agencyId)).filter(isOfferableIncident);
    if (incidents.length === 0) return [];

    const assignments: ResponderAssignment[] = responderOpsRepository.isConfigured()
      ? await responderOpsRepository.listAssignmentsForAgency(principal.agencyId, {
          includeCompleted: false,
          limit: 200,
        })
      : [];
    const counts = new Map<string, number>();
    for (const a of assignments) {
      counts.set(a.incidentId, (counts.get(a.incidentId) ?? 0) + 1);
    }

    return incidents
      .map((incident) => toIncidentSummary(incident, counts.get(incident.incidentId) ?? 0))
      .sort(
        (a, b) =>
          priorityRank(a.priority) - priorityRank(b.priority) ||
          (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0),
      )
      .slice(0, INCIDENT_DIRECTORY_PAGE_SIZE);
  }

  /**
   * Resolves a path reference to a real incident ID.
   * - A mobile code (`MI-7K3-Q9X`, any casing/spacing) is looked up inside the caller's agency.
   * - Anything else is treated as a raw incident ID and returned unchanged.
   * Returns `null` when a mobile code matches nothing; throws on an ambiguous code.
   */
  async resolveIncidentRef(
    principal: VerifiedResponderPrincipal,
    ref: string,
  ): Promise<string | null> {
    const code = parseMobileIncidentCode(ref);
    if (!code) return ref;
    const matches = (await this.loadAgencyIncidents(principal.agencyId)).filter(
      (incident) => deriveMobileIncidentCode(incident.incidentId) === code,
    );
    if (matches.length === 0) return null;
    if (matches.length > 1) throw new AmbiguousMobileCodeError(code);
    return matches[0]!.incidentId;
  }
}

export const responderIncidentDirectory = new ResponderIncidentDirectory();
