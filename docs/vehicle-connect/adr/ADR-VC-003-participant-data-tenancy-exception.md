# ADR-VC-003 — Platform-scoped participant data (exception to agencyId partitioning)

**Status:** Accepted (founder, 2026-11-29)
**Related:** ADR-VC-001, ADR-VC-005
**Overrides (narrowly):** `.cursor/rules/rapid-cortex-global-features.mdc` §1 "every read and write must be scoped to the current agency"

## Context
Participants are civilians who belong to the platform. They may voluntarily assist several agencies. Inventing synthetic agency IDs for them would be false tenancy and would duplicate manufacturer credentials per agency.

## Decision
Two storage domains, one mediating service.

### Platform-scoped (no `agencyId`)
Participants, vehicles, manufacturer connections, enrollment/notification/location consent, authorized location snapshots, manufacturer capability registry and approval records, platform flags/kill switches, participant-side audit.

### Agency-scoped (`agencyId` in the partition key, always)
Assistance requests, incident associations, participant responses to requests, incident-specific media consent, media sessions, recorded evidence and chain of custody, responder grants, agency audit (via existing `AuditRepository`).

### Key patterns (adapted to verified conventions)
```text
Platform  vc-participants        PK=PARTICIPANT#{id}   SK=PROFILE | VEHICLE#{vid} | CONN#{mfr} | CONSENT#{type}#{iso} | NOTIFPREF | AUDIT#...(see C4)
Platform  vc-vehicle-cells       PK=CELL#{geohash5}    SK=VEHICLE#{vid}          (TTL 2h, latest point only)
Platform  vc-registry            PK=MFR#{id}           SK=CAPABILITIES | APPROVAL#{n} ; PK=FLAGS SK=GLOBAL|MFR#{id}|KILL#...
Agency    vc-agency              PK=AGENCY#{agencyId}  SK=REQUEST#{rid} | REQUEST#{rid}#RECIPIENT#{id} | REQUEST#{rid}#EVENT#{iso}#{n}
                                                       | EVIDENCE#{eid} | EVIDENCE#{eid}#COC#{n} | GRANT#{gid} | VC_CONFIG
```
GSIs on `vc-agency`: `ByIncident`, `ByRequest`, `ByTokenHash` (sparse, resolves a secure link), `ByAgencyStatus` (PK `AGENCY#{a}#STATUS#{s}` for per-agency sweepers). Full access-pattern table: Phase 0 §8.

### Mediation
A dedicated **Vehicle Connect Bridge** service (Lambda set) is the only code allowed to touch both domains. Every cross-boundary operation performs application-layer authorization: participant identity, request state, recipient binding, consent, flags/kill switch, and agency match.

### Hard requirements
1. **Separate IAM roles** per function family (participant API, agency API, bridge, notifier, media validator, sweepers). Agency roles have **no** permission on `vc-participants`, `vc-vehicle-cells`, or the participant PII KMS key.
2. **No agency directory access.** There is no API that lists or searches participants. Agencies see counts and anonymous recipient IDs; contact data is never disclosed to agencies.
3. **No cross-agency visibility.** One participant response row exists per `(agency, request, recipient)`; nothing links the same participant across agencies in agency-visible data (participant reference is an encrypted, per-request pseudonym).
4. **Field-level encryption** (KMS data keys) for phone, email, VIN and precise locations, in addition to table SSE-KMS and TLS.
5. **Minimum disclosure** after acceptance only: vehicle manufacturer/model/color/nickname-level info needed operationally; no owner name, phone, email, or account IDs.
6. **Location snapshots:** latest point only, TTL ≤ 2 hours, no history; matching reads are audited (counts, not identities).
7. **Auditable access** to participant data in a platform audit table (C4).
8. **Consent-based matching** only; participant-device location is never treated as vehicle location.
9. **Manufacturer credentials** are stored once per participant connection (Secrets Manager/KMS), never copied into agency records.
10. One participant can assist multiple agencies without membership in any tenant.

## Narrow scope statement
This exception applies **only** to the Vehicle Connect participant domain tables listed above. All other repository data keeps `agencyId` isolation unchanged. Scheduled/system Lambdas that touch agency rows iterate per agency (they never process rows across agencies in one pass).

## Consequences
- Rule-1 checklist item is satisfied for agency-domain tables and replaced by "participant-self or bridge-mediated" for platform tables.
- Compensating control tests: static IAM template tests (agency roles lack participant resources), authz tests for IDOR on participant routes, bridge authorization matrix tests.
