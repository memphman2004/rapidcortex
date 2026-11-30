# Manufacturer Approvals, Live Camera Authorization, Recorded Footage and Fleet Telemetry Preparation

Nothing here is approved or enabled. No `ManufacturerApprovalRecord` exists for any manufacturer. See the status vocabulary in [`TESLA-FLEET-API-REGISTRATION.md`](./TESLA-FLEET-API-REGISTRATION.md).

## 1. ManufacturerApprovalRecord

Schema: `packages/shared/src/vehicle-connect/platform/registry.ts` (`vehicleConnectManufacturerApprovalRecordSchema`). Workflow: `apps/api/src/vehicle-connect/platform/approvals/manufacturerApprovalService.ts`.

| Field | Purpose |
|---|---|
| `manufacturer`, `capabilities`, `regions`, `useCases` | What is authorized, where, and for what purpose |
| `agreementRef`, `agreementSha256`, `documentationRef` | Authorization reference and documentation |
| `emergencyUseAuthorized` | Written emergency-use authorization |
| `effectiveAt`, `expiresAt` | Validity window |
| `technicalVerificationStatus`, `technicalVerificationRef` | `not_verified` / `in_progress` / `verified` / `failed`. `verified` requires a reference |
| `approvedBy`, `approvedAt`, `secondApprover`, `secondApprovedAt` | Two distinct approvers with timestamps |
| `revokedAt`, `revokedBy`, `revokedReason` | Revocation status and reason |
| `history` | Append-only audit history (proposed, second_approved, revoked, expired) |

Controls:

- **Dual control.** A record exists only after two distinct individuals approved. `propose` creates a proposal that no gate ever consults. `secondApprove` by the proposer is refused (`SELF_APPROVAL`).
- **Who may act.** Only `rcsuperadmin` and `rcadmin` (`isManufacturerApproverRole`). Agency administrators, `rcitadmin` and every product-vertical role are refused (`FORBIDDEN`). Manufacturer-level authorization is a platform decision.
- **Append-only.** There is no update path for approved fields. Revocation and expiry only add `revokedAt`/history.
- **Revocation** requires a reason, is immediate and permanent, and wins over expiry.
- **Expiry** is evaluated at call time by every gate (a stale list cannot authorize) and swept by `sweepExpired` (idempotent).
- **Sessions.** Revoked or expired approvals block new sessions and terminate affected active manufacturer sessions through `ManufacturerSessionRegistryPort`, unless another active approval of at least equal strength (emergency authorization, technical verification for camera) still covers the session. Termination failures are counted and reported but never abort the revocation.
- **No secrets.** The schema rejects credential-looking text; the service never accepts or stores a manufacturer token, key or secret.
- **Audit.** `manufacturer_approval.proposed|activated|rejected|revoked|expired|sessions_terminated`, plus `camera.session_terminated`. Audit failures never abort the workflow.

Not yet built: the HTTP surface and persistence adapter for this service (ports and an in-memory implementation exist), and the scheduled sweep Lambda. Both need infrastructure review.

## 2. Flags versus approval

`TESLA_EMERGENCY_USE_APPROVED` records that written authorization exists; it does not replace the record. Technical verification (`TESLA_LIVE_CAMERA_TECHNICALLY_VERIFIED` and the record's status), manufacturer authorization and activation are three independent requirements. Flag changes are audited and can never override approval or consent ([`FEATURE-FLAGS.md`](./FEATURE-FLAGS.md)).

## 3. Live camera: twelve layers

`evaluateLiveCameraAuthorization` (`tesla/camera-authorization.ts`) evaluates these in order and reports the first failure:

| # | Layer | Failing example |
|---|---|---|
| 1 | Vehicle Connect globally enabled | parent or live-video flag off, global kill switch |
| 2 | Agency entitlement | agency not entitled, agency kill switch |
| 3 | Tesla manufacturer integration enabled | Tesla flags off, Tesla kill switch |
| 4 | Written Tesla emergency-use authorization recorded | flag off, no active record, revoked, expired, self-approved, region not covered |
| 5 | Manufacturer camera capability approved | registry not `available`, record does not name `liveExteriorVideo` |
| 6 | Technical interface independently verified | `TESLA_LIVE_CAMERA_TECHNICALLY_VERIFIED` off or record unverified |
| 7 | Valid dual-control approval record | distinct approvers, effective, unexpired, unrevoked, verified |
| 8 | Authorized and eligible incident | no incident, other agency, closed, ineligible |
| 9 | Dispatcher authorization | missing, unauthorized, other agency |
| 10 | Explicit incident-specific participant consent | no purpose consent, revoked, wrong incident, expired, location-only |
| 11 | Valid camera-related OAuth permission | connection lacks `vehicle_cmds` (cannot occur while the step-up workflow is unapproved) |
| 12 | Supported vehicle hardware and operational status | inactive registration, no camera hardware, offline |

A backstop call to the unified gate follows. Production-class stages additionally need a human production approval reference.

Even with all twelve satisfied, **no stream starts**: no Tesla-supported camera endpoint exists, so the executor returns `INTERFACE_NOT_VERIFIED` and makes no request. The step-up workflow (`tesla_vehicle_cmds_scope`) stays disabled (`TESLA_CAMERA_STEP_UP_WORKFLOW_APPROVED = false`) until approved. Prefer a camera-only permission if Tesla offers one over `vehicle_cmds`. Never emulate an undocumented Tesla camera interface.

## 4. Live and recorded footage

The platform supports both capabilities, and they are separate:

- **Live** requires the full model above. It is never inferred from recorded media.
- **Recorded footage** reaches the platform through **manual upload**, which is independent of any Tesla approval: S3 ingestion, malware scan (GuardDuty), codec validation, SHA-256 hashing, dispatcher review, responder sharing and retention (`platform/media.ts`, `media/postScanValidator.ts`, `retention/purgeService.ts`). Cabin audio is rejected (D9).
- **Direct Tesla recording retrieval** (`tesla_recorded_video`, `TESLA_RECORDED_VIDEO_API_ENABLED`) is disabled and unmapped.
- Recorded footage is never labeled live; media records carry their own provenance.

## 5. Fleet Telemetry preparation (documentation only)

Nothing is configured, no vehicle is registered, no persistent infrastructure is provisioned, and `configure_fleet_telemetry` stays unmapped. Dependencies to resolve before any work starts:

1. Tesla approval of the developer application and the partner registration (not granted).
2. Virtual Key pairing per vehicle (`https://tesla.com/_ak/connect.nexcortiq.us`), which needs the owner and a vehicle key flow.
3. Signed vehicle-command protocol support (Tesla's `vehicle-command` proxy/SDK). Fleet Telemetry configuration is not plain REST.
4. A telemetry ingestion endpoint that Tesla's vehicles stream to (public TLS endpoint, client-certificate handling, regional constraints). This is persistent infrastructure and needs cost, security and CJIS review.
5. Data minimization, retention and consent for continuous location (the incident-bound consent model does not cover continuous tracking).
6. A written Tesla emergency-use authorization naming `fleetTelemetry`, recorded as a dual-control approval.
7. `TESLA_TELEMETRY_ENABLED` and the registry state `fleetTelemetry = available`, both false/pending today.
