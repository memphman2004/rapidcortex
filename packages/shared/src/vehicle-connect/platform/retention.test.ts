import { describe, expect, it } from "vitest";
import { VC_RETENTION_CATEGORIES, decidePurge, ttlMayDelete, type VehicleConnectRetentionConfig } from "./index.js";

const now = new Date("2026-06-30T00:00:00.000Z");
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();
const ver = [{ bucket: "bkt-xyz", key: "k", versionId: "v1" }];
const config: VehicleConnectRetentionConfig = {
  agencyEvidencePolicies: [
    { agencyId: "ag1", retainDays: 365, objectLockMode: "GOVERNANCE", approvedBy: "records-officer", approvedAt: "2026-01-01T00:00:00.000Z" },
  ],
};

describe("evidence retention", () => {
  it("never purges evidence without an explicit agency policy (no hardcoded period)", () => {
    expect(decidePurge({ id: "e1", category: "accepted_evidence", createdAt: daysAgo(5000), agencyId: "ag2", versions: ver }, config, now)).toEqual({ action: "skip", reason: "NO_AGENCY_POLICY" });
    expect(decidePurge({ id: "e1", category: "accepted_evidence", createdAt: daysAgo(5000), versions: ver }, config, now)).toEqual({ action: "skip", reason: "NO_AGENCY_POLICY" });
    expect(decidePurge({ id: "e1", category: "accepted_evidence", createdAt: daysAgo(5000), agencyId: "ag2", versions: ver }, {}, now).action).toBe("skip");
  });
  it("purges evidence only after the agency's configured window", () => {
    expect(decidePurge({ id: "e", category: "accepted_evidence", createdAt: daysAgo(100), agencyId: "ag1", versions: ver }, config, now)).toEqual({ action: "skip", reason: "NOT_YET_EXPIRED" });
    expect(decidePurge({ id: "e", category: "accepted_evidence", createdAt: daysAgo(400), agencyId: "ag1", versions: ver }, config, now)).toEqual({ action: "delete", reason: "RETENTION_ELAPSED" });
  });
  it("legal hold always wins", () => {
    expect(decidePurge({ id: "e", category: "accepted_evidence", createdAt: daysAgo(4000), agencyId: "ag1", legalHold: true, versions: ver }, config, now)).toEqual({ action: "skip", reason: "LEGAL_HOLD" });
    expect(decidePurge({ id: "e", category: "evidence_legal_hold", createdAt: daysAgo(4000), agencyId: "ag1", versions: ver }, config, now).action).toBe("skip");
  });
  it("active, malformed or unverifiable object lock blocks deletion", () => {
    const base = { id: "e", category: "accepted_evidence", createdAt: daysAgo(4000), agencyId: "ag1", versions: ver };
    expect(decidePurge({ ...base, objectLockRetainUntil: new Date(now.getTime() + 86_400_000).toISOString() }, config, now)).toEqual({ action: "skip", reason: "OBJECT_LOCK_ACTIVE" });
    expect(decidePurge({ ...base, objectLockRetainUntil: daysAgo(1) }, config, now).action).toBe("delete");
  });
  it("requires explicit object versions for S3-backed categories", () => {
    expect(decidePurge({ id: "r", category: "rejected_media", createdAt: daysAgo(100) }, config, now)).toEqual({ action: "skip", reason: "VERSIONS_MISSING" });
    expect(decidePurge({ id: "r", category: "rejected_media", createdAt: daysAgo(100), versions: [] }, config, now).action).toBe("skip");
  });
});

describe("platform categories", () => {
  it("audit records are never purged by the retention service", () => {
    expect(decidePurge({ id: "a", category: "audit_record", createdAt: daysAgo(9999) }, config, now)).toEqual({ action: "skip", reason: "AUDIT_RECORDS_NOT_PURGEABLE" });
  });
  it("short-lived data expires on configured/default windows", () => {
    expect(decidePurge({ id: "t", category: "temporary_location_snapshot", createdAt: daysAgo(2) }, config, now).action).toBe("delete");
    expect(decidePurge({ id: "t", category: "temporary_location_snapshot", createdAt: daysAgo(0) }, config, now)).toEqual({ action: "skip", reason: "NOT_YET_EXPIRED" });
    expect(decidePurge({ id: "t", category: "temporary_assistance_request", createdAt: daysAgo(3) }, { platformDays: { temporary_assistance_request: 1 } }, now).action).toBe("delete");
  });
  it("participant data, credentials and quarantine need an explicit window", () => {
    for (const category of ["participant_information", "manufacturer_credentials"] as const) {
      expect(decidePurge({ id: "p", category, createdAt: daysAgo(9999) }, {}, now)).toEqual({ action: "skip", reason: "CATEGORY_NOT_PURGEABLE" });
    }
    expect(decidePurge({ id: "q", category: "quarantined_media", createdAt: daysAgo(9999), versions: ver }, {}, now).action).toBe("skip");
    expect(decidePurge({ id: "q", category: "quarantined_media", createdAt: daysAgo(100), versions: ver }, { platformDays: { quarantined_media: 90 } }, now).action).toBe("delete");
  });
  it("invalid candidates are skipped", () => {
    expect(decidePurge({ id: "", category: "nope" }, config, now)).toEqual({ action: "skip", reason: "CANDIDATE_INVALID" });
    expect(decidePurge(null, config, now).action).toBe("skip");
  });
  it("covers every category and forbids TTL-only deletion for evidence/audit/quarantine", () => {
    expect(VC_RETENTION_CATEGORIES).toHaveLength(12);
    for (const c of ["accepted_evidence", "evidence_legal_hold", "audit_record", "quarantined_media"] as const) expect(ttlMayDelete(c)).toBe(false);
    expect(ttlMayDelete("temporary_location_snapshot")).toBe(true);
  });
});
