import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Incident, ResponderAssignment } from "rapid-cortex-shared";
import { deriveMobileIncidentCode } from "rapid-cortex-shared";

const listAssignmentsForAgency = vi.fn();
vi.mock("../../../repositories/responderOpsRepository.js", () => ({
  responderOpsRepository: {
    isConfigured: () => true,
    listAssignmentsForAgency: (...args: unknown[]) => listAssignmentsForAgency(...args),
  },
}));
vi.mock("../../../repositories/incidentRepository.js", () => ({
  IncidentRepository: class {},
}));

import {
  AmbiguousMobileCodeError,
  INCIDENT_DIRECTORY_PAGE_SIZE,
  ResponderIncidentDirectory,
  isOfferableIncident,
} from "../incidentDirectory.js";
import type { VerifiedResponderPrincipal } from "../authz.js";

const principal = { agencyId: "agency-a" } as unknown as VerifiedResponderPrincipal;

function incident(overrides: Partial<Incident> & { incidentId: string }): Incident {
  return {
    agencyId: "agency-a",
    title: "Test",
    category: "medical",
    urgency: "moderate",
    status: "active",
    source: "phone",
    createdAt: "2026-11-27T10:00:00.000Z",
    updatedAt: "2026-11-27T10:00:00.000Z",
    callerAddressLine: "1 Main St",
    ...overrides,
  } as unknown as Incident;
}

function directoryFor(rows: Incident[]) {
  const repo = { listByAgencyWithLimit: vi.fn().mockResolvedValue(rows) };
  return { directory: new ResponderIncidentDirectory(repo as never), repo };
}

describe("ResponderIncidentDirectory", () => {
  beforeEach(() => {
    listAssignmentsForAgency.mockReset();
    listAssignmentsForAgency.mockResolvedValue([]);
  });

  it("scopes the query to the caller's agency and drops foreign rows", async () => {
    const { directory, repo } = directoryFor([
      incident({ incidentId: "inc_mine" }),
      incident({ incidentId: "inc_theirs", agencyId: "agency-b" }),
    ]);
    const items = await directory.listOfferable(principal);
    expect(repo.listByAgencyWithLimit).toHaveBeenCalledWith("agency-a", expect.any(Number));
    expect(items.map((i) => i.incidentId)).toEqual(["inc_mine"]);
  });

  it("only offers live incidents (no completed, archived, demo or dispatch-blocked)", async () => {
    expect(isOfferableIncident(incident({ incidentId: "a", status: "active" }))).toBe(true);
    expect(isOfferableIncident(incident({ incidentId: "b", status: "in_progress" }))).toBe(true);
    expect(isOfferableIncident(incident({ incidentId: "c", status: "completed" }))).toBe(false);
    expect(isOfferableIncident(incident({ incidentId: "d", status: "archived" }))).toBe(false);
    expect(
      isOfferableIncident(incident({ incidentId: "e", isDemoIncident: true } as Partial<Incident> & { incidentId: string })),
    ).toBe(false);
    expect(
      isOfferableIncident(incident({ incidentId: "f", dispatchBlocked: true } as Partial<Incident> & { incidentId: string })),
    ).toBe(false);
  });

  it("returns minimized summaries with the mobile code and no caller data", async () => {
    const { directory } = directoryFor([
      incident({
        incidentId: "inc_1",
        callerCallback: "+13195550100",
        cadCallerName: "Jane Caller",
      } as Partial<Incident> & { incidentId: string }),
    ]);
    const [row] = await directory.listOfferable(principal);
    expect(row!.mobileCode).toBe(deriveMobileIncidentCode("inc_1"));
    expect(Object.keys(row!).sort()).toEqual(
      [
        "addressLine",
        "assignedUnitCount",
        "createdAt",
        "incidentId",
        "incidentType",
        "mobileCode",
        "priority",
        "status",
        "updatedAt",
      ].sort(),
    );
    expect(JSON.stringify(row)).not.toContain("3195550100");
    expect(JSON.stringify(row)).not.toContain("Jane");
  });

  it("orders by urgency then recency and reports how many units are assigned", async () => {
    listAssignmentsForAgency.mockResolvedValue([
      { incidentId: "inc_old_p1" },
      { incidentId: "inc_old_p1" },
    ] as unknown as ResponderAssignment[]);
    const { directory } = directoryFor([
      incident({ incidentId: "inc_new_p3", cadPriority: "P3", createdAt: "2026-11-27T12:00:00.000Z" } as never),
      incident({ incidentId: "inc_old_p1", cadPriority: "P1", createdAt: "2026-11-27T08:00:00.000Z" } as never),
      incident({ incidentId: "inc_mid_p3", cadPriority: "P3", createdAt: "2026-11-27T10:00:00.000Z" } as never),
    ]);
    const items = await directory.listOfferable(principal);
    expect(items.map((i) => i.incidentId)).toEqual(["inc_old_p1", "inc_new_p3", "inc_mid_p3"]);
    expect(items[0]!.assignedUnitCount).toBe(2);
    expect(items[1]!.assignedUnitCount).toBe(0);
  });

  it("caps the page size", async () => {
    const rows = Array.from({ length: INCIDENT_DIRECTORY_PAGE_SIZE + 25 }, (_, i) =>
      incident({ incidentId: `inc_${i}` }),
    );
    const { directory } = directoryFor(rows);
    expect(await directory.listOfferable(principal)).toHaveLength(INCIDENT_DIRECTORY_PAGE_SIZE);
  });

  describe("resolveIncidentRef", () => {
    it("passes raw incident IDs through without touching storage", async () => {
      const { directory, repo } = directoryFor([]);
      expect(await directory.resolveIncidentRef(principal, "inc_raw")).toBe("inc_raw");
      expect(repo.listByAgencyWithLimit).not.toHaveBeenCalled();
    });

    it("resolves a mobile code (any casing/spacing) inside the agency", async () => {
      const { directory } = directoryFor([incident({ incidentId: "inc_target" }), incident({ incidentId: "inc_other" })]);
      const code = deriveMobileIncidentCode("inc_target");
      expect(await directory.resolveIncidentRef(principal, code.toLowerCase().replace(/-/g, " "))).toBe("inc_target");
    });

    it("returns null for a code that is not in this agency", async () => {
      const { directory } = directoryFor([incident({ incidentId: "inc_other" })]);
      expect(await directory.resolveIncidentRef(principal, deriveMobileIncidentCode("inc_elsewhere"))).toBeNull();
    });

    it("never resolves a code to another tenant's incident", async () => {
      const { directory } = directoryFor([incident({ incidentId: "inc_theirs", agencyId: "agency-b" })]);
      expect(await directory.resolveIncidentRef(principal, deriveMobileIncidentCode("inc_theirs"))).toBeNull();
    });

    it("refuses to guess when a code is ambiguous", async () => {
      const { directory } = directoryFor([incident({ incidentId: "inc_same" }), incident({ incidentId: "inc_same" })]);
      await expect(
        directory.resolveIncidentRef(principal, deriveMobileIncidentCode("inc_same")),
      ).rejects.toBeInstanceOf(AmbiguousMobileCodeError);
    });
  });
});
