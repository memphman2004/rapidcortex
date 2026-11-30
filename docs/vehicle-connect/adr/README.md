# Vehicle Connect — Architecture Decision Records

Scope: NexCort iQ Vehicle Connect (module under iQ Vision). Account `158961537080` (nexcortiq-prod) only. Nothing here applies to `621957412915` (Nex iQ CAD).

Detailed design lives in [`../PHASE-0-ARCHITECTURE.md`](../PHASE-0-ARCHITECTURE.md) (v2). ADRs record the decision, the reason, and **every explicit exception to an existing repository policy**.

| ADR | Title | Status | Policy exceptions |
|---|---|---|---|
| [ADR-VC-001](./ADR-VC-001-participant-authentication.md) | Dedicated participant Cognito user pool | Accepted 2026-11-29 | None to existing auth; new resources only |
| [ADR-VC-002](./ADR-VC-002-public-portal-location.md) | Separate Next.js app `apps/vehicle-connect` | Accepted 2026-11-29 | Monorepo layout list in `.cursorrules` needs update |
| [ADR-VC-003](./ADR-VC-003-participant-data-tenancy-exception.md) | Platform-scoped participant data (agencyId exception) | Accepted 2026-11-29 | **Global rule §1 (agencyId on every access)** — narrowly scoped |
| [ADR-VC-004](./ADR-VC-004-feature-flag-policy-exception.md) | All Vehicle Connect flags default OFF | Accepted 2026-11-29 | **`.cursorrules` "never default new flags to off"**; "add `=1` to env scripts" |
| [ADR-VC-005](./ADR-VC-005-malware-scanning-guardduty.md) | GuardDuty Malware Protection for S3 + isolated ingestion | Accepted 2026-11-29 | None to existing media; new buckets only |
| [ADR-VC-006](./ADR-VC-006-sms-sender-and-10dlc.md) | Dedicated SMS identity and 10DLC campaign | Accepted 2026-11-29 | Existing SMS factory shared-pool fallback is **not** used |
| [ADR-VC-007](./ADR-VC-007-proposed-additional-policy-exceptions.md) | Additional policy conflicts found in review | **PROPOSED — needs approval** | See file |

Approver: founder. Date format YYYY-MM-DD. ADRs are append-only; supersede rather than edit once implementation starts.
