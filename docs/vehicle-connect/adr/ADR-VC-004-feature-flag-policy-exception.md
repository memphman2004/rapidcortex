# ADR-VC-004 — Vehicle Connect feature flags default OFF (fail closed)

**Status:** Accepted (founder, 2026-11-29)
**Overrides (narrowly):** `.cursorrules` "Never default new feature flags to off" and the rule "add `NEXT_PUBLIC_ENABLE_YOURFLAG=1` to `.env.example` and `scripts/env-api-dev.sh`" — permitted by the repo's own exception for legal/ops-risk features.

## Decision
All Vehicle Connect flags default to **false**. Missing, empty, or malformed values evaluate to **false** (strict parse: only `true`/`1` enable). Flags are enforced in backend services; frontend flags only hide UI.

### Flags
```env
VEHICLE_CONNECT_ENABLED=false                       # root; required by every child
VEHICLE_CONNECT_PUBLIC_PORTAL_ENABLED=false
VEHICLE_CONNECT_SIMULATION_ENABLED=false
VEHICLE_CONNECT_REGISTRATION_ENABLED=false
VEHICLE_CONNECT_SMS_ENABLED=false
VEHICLE_CONNECT_EMAIL_ENABLED=false
VEHICLE_CONNECT_PWA_ENABLED=false
VEHICLE_CONNECT_MANUAL_UPLOAD_ENABLED=false
VEHICLE_CONNECT_RECORDED_VIDEO_ENABLED=false
VEHICLE_CONNECT_LIVE_VIDEO_ENABLED=false
VEHICLE_CONNECT_RESPONDER_SHARING_ENABLED=false
VEHICLE_CONNECT_MANUFACTURER_LOCATION_ENABLED=false
VEHICLE_CONNECT_NATIVE_NOTIFICATIONS_ENABLED=false
VEHICLE_CONNECT_TESLA_ENABLED=false
TESLA_EMERGENCY_USE_APPROVED=false
TESLA_TELEMETRY_ENABLED=false
TESLA_LIVE_VIDEO_ENABLED=false
TESLA_RECORDED_VIDEO_API_ENABLED=false
```
`TESLA_INTEGRATION_ENABLED` and `TESLA_NATIVE_NOTIFICATIONS_ENABLED` from the original directive are superseded by `VEHICLE_CONNECT_TESLA_ENABLED` and the generic native-notification flag plus capability registry (confirm).

### Hierarchy (child requires every ancestor)
```text
VEHICLE_CONNECT_ENABLED
├─ PUBLIC_PORTAL ─┬─ REGISTRATION
│                 ├─ PWA
│                 ├─ SMS   (also requires verified sender config + campaign id)
│                 └─ EMAIL
├─ SIMULATION        (hard guard: only stage `staging` or local/test; refuses to start in dev|prod|pilot)
├─ RECORDED_VIDEO ── MANUAL_UPLOAD
├─ LIVE_VIDEO
├─ RESPONDER_SHARING (needs RECORDED_VIDEO or LIVE_VIDEO)
├─ MANUFACTURER_LOCATION
├─ NATIVE_NOTIFICATIONS
└─ TESLA ─┬─ TESLA_EMERGENCY_USE_APPROVED  (permission only; needs approval record)
          ├─ TESLA_TELEMETRY_ENABLED       (+ MANUFACTURER_LOCATION + approval)
          ├─ TESLA_LIVE_VIDEO_ENABLED      (+ LIVE_VIDEO + approval)
          └─ TESLA_RECORDED_VIDEO_API_ENABLED (+ RECORDED_VIDEO + approval)
```

### Layers (effective = AND of all; a lower layer can only restrict)
1. **Environment** (deployment config).
2. **Platform runtime store** (`vc-registry`): global kill switch, per-manufacturer kill switch, per-region disable.
3. **Agency config** (`vc-agency` `VC_CONFIG`): agency-level enablement, features allowed, limits.
4. **Manufacturer authorization** (below), validated independently.
One function, `resolveVehicleConnectGate(feature, { agencyId?, manufacturer? })`, returns `{ allowed, deniedBy }`. Every handler, adapter call, presign, heartbeat and notifier send calls it. A lint/test fails if a handler reads a flag directly.

### Manufacturer approval is independent of flags
`ManufacturerApprovalRecord` (`vc-registry`, `MFR#{id}/APPROVAL#{n}`): scope (capabilities, regions), `agreementRef` (document ID + SHA-256), `approvedBy`, **second approver** (dual control), `approvedAt`, `expiresAt`, `revokedAt`. Created only by `rcsuperadmin`. The enforcement wrapper requires **flag AND active approval record AND registry state `available`**. Setting `TESLA_EMERGENCY_USE_APPROVED=true` alone never enables anything; no real Tesla emergency workflow runs until the founder confirms written authorization and interfaces are verified.

### Kill switches
Global, per-manufacturer, per-agency. DynamoDB-backed, evaluated with a ≤5 s cache. On activation (DynamoDB Stream → SQS fan-out, per agency): new actions blocked ≤5 s; active media sessions terminated, responder grants revoked, multipart uploads aborted, notifications halted ≤30 s (targets; verified in staging drills).

### Audit of flag changes
- Runtime changes: platform audit event with before/after, actor, reason.
- Environment changes: `deploy.sh` runs `scripts/check-vehicle-connect-flags.sh` (to be written) which (a) fails on stages `dev`/`prod`/`pilot` if any Vehicle Connect flag is true without a recorded authorization reference, (b) writes a `vehicle_connect.flags.deployed` audit event with the flag diff, git SHA and operator. A drift alarm compares effective env flags with the last audited baseline.

### Environments
Dev/test/automation may explicitly enable simulation and mock providers. `.env.example` and `scripts/env-api-staging.sh` get explicit `false` lines. **`scripts/env-api-dev.sh` is the live-production environment script and is not edited** (missing = false anyway).

## Consequences
Default-off tests replace the standard default-on test. Operators must enable features deliberately and in order.
