# ADR-VC-007 — Policy conflicts and Phase 0 decisions (ACCEPTED for Phase 1)

**Status:** ACCEPTED as the basis for Phase 1 by "Phase 0 Decisions and Phase 1 Authorization". Supersedes the earlier PROPOSED draft.
**File name note:** the filename keeps `proposed` so existing links remain valid.
**Still in force:** all seven go-live gates (G-STAGE, G-DNS, G-MEDIA, G-SMS, G-LEGAL, G-TESLA, G-PROD) and every previously approved safeguard.

## Decisions

| ID | Decision | Implementation (Phase 1) | Verified by |
|---|---|---|---|
| D1 (C1) | Hosts: production `connect.nexcortiq.us`, staging `connect-staging.nexcortiq.us`. `connect-dev.nexcortiq.us` is **forbidden**. `DeploymentStage=dev` is live production. | `platform/environment.ts` (`checkVehicleConnectEnvironment`: forbidden host, host/stage mismatch, mocks/simulation on production-class stages, approval-ref pattern, staging targeting prod-named resources); `scripts/vehicle-connect-deploy-guard.sh`; template `DeploymentStage` AllowedValues `[staging]`, CORS origin pinned | `environment.test.ts`, `adapter.test.ts` |
| D2 (C2) | Dedicated agency Lambda on `ANY /api/vision/vehicle-connect/{proxy+}`. `VisionHttpFunction` and its IAM are **unchanged**. Participant API is a separate HttpApi with a separate authorizer. | `handlers/agencyHttp.ts`, `handlers/participantHttp.ts`; route `RouteVehicleConnectAgency` (more specific than `RouteVisionProxy` in `stack-app-sam-6.yaml`; HTTP API picks the most specific route); `ParticipantHttpApi` | `handlers.test.ts` (participant token → 403 on agency; agency claims → 403 on participant) |
| D3 (C3) | Independent IAM roles + permission boundary: participant API, agency API, manufacturer, notification, media ingestion, media validation, evidence, retention, audit, live video (no permissions), break-glass. No table ARNs added to shards A/B/C. | `stack-app-sam-vehicle-connect.yaml` | Static template review; `check-iam-*` scripts (see Phase 1 report) |
| D4 (C4) | Dedicated platform-scoped audit table; agency activity also projected to agency audit infrastructure via correlation id only. Never log tokens, keys, passwords, precise locations or secure-link tokens. | `platform/audit.ts` (23 event types, redaction, coarse coordinates, agency projection), `audit/platformAuditWriter.ts` (never throws) | `audit.test.ts` |
| D5 (C5/C16) | Independent SMS wrapper, no shared sender, no Pre-Arrival fallback, fail-closed consent/opt-out, rate limit, dedupe, expiry, STOP/HELP, audit. **Real participant messaging disabled.** See ADR-VC-008 for registration options. | `platform/notifications.ts`, `notifications/notifier.ts`; template pins `VEHICLE_CONNECT_SMS_ENABLED` to `"false"` and grants no send permissions; boundary denies `sms-voice:*`, `mobiletargeting:*`, `sns:Publish`, `ses:Send*` | `notifications.test.ts`, `notifier.test.ts` |
| D6 | Email verification first; mobile verification is a separate workflow; simulated phones are never eligible for real notifications; CAD/Pre-Arrival messaging is never used. | `VcPhoneVerification` (`otp_verified` / `simulated` / `unverified`); `evaluateSendEligibility` | `notifier.test.ts` |
| D7 (C14) | Retention purge service before any real upload. 12 categories; agency-configurable evidence retention (**no** nationwide default); dry-run; idempotent; explicit object-version deletion; live legal-hold and Object Lock verification; audit; retry; DynamoDB TTL is never the evidence deletion mechanism. | `platform/retention.ts`, `retention/purgeService.ts`; MediaTable has no TTL | `retention.test.ts`, `purgeService.test.ts` |
| D8 (C11) | Reuse the iQ Vision add-on/subscription entitlement system; Vehicle Connect has its own agency-level entitlement; defaults disabled; never auto-enabled for existing Vision subscribers; no pricing in Phase 1. | `platform/entitlements.ts` (`vision.vehicle_connect`, parent `vision.iq_vision`) | `entitlements-and-matching.test.ts` |
| D9 (C17) | Cabin audio: exterior video only. Any audio track → **reject** (not mute), original not promoted, participant told to export video-only, rejected upload deleted per retention. Originals are never silently altered. | `media.ts` (`evaluateInspectionReport` → `AUDIO_TRACK_PRESENT`), `media/postScanValidator.ts` | `media.test.ts`, `postScanValidator.test.ts` |
| D10 | Accepted-evidence bucket: versioning + S3 Object Lock **Governance**. Not applied to ingest/quarantine/rejected/incomplete/preview/synthetic buckets. Per-version legal holds. `s3:BypassGovernanceRetention` only for an audited break-glass role. | `EvidenceBucket` (`ObjectLockEnabled` behind parameter default `false`), bucket policy denies bypass to everyone but `BreakGlassEvidenceRole`, boundary denies bypass to all service roles; `ObjectStorePort` has no bypass option | `purgeService.test.ts` |
| D11 | Authoritative flags (all false, strict `true`/`1`): `VEHICLE_CONNECT_TESLA_ENABLED`, `TESLA_EMERGENCY_USE_APPROVED`, `TESLA_TELEMETRY_ENABLED`, `TESLA_LIVE_VIDEO_ENABLED`, `TESLA_RECORDED_VIDEO_API_ENABLED`, `VEHICLE_CONNECT_NATIVE_NOTIFICATIONS_ENABLED` plus the 12 platform flags. Superseded names are never read. A flag alone never authorizes anything: manufacturer approval, API capability, agency entitlement, participant consent, incident eligibility, flag and environment authorization are independent requirements. | `platform/flags.ts` (`resolveVcGate`), `registry.ts` | `flags.test.ts`, `adapter.test.ts`, `handlers.test.ts` |
| D12 | GuardDuty cost corrected; costs classified; no always-on infrastructure; no persistent telemetry in Phase 1. | Phase 0 doc §25 | — |
| D13 | Authoritative SHA-256 streamed from the exact object version **after** a successful scan; no application reads before scan success; real GuardDuty statuses; decisions bound to exact object version; unknown/unsupported/failed/missing fail closed; sandboxed processing. | `media/postScanValidator.ts`, `media.ts` (`mapGuardDutyScanStatus`) | `postScanValidator.test.ts` |
| D14 | Landing page text updated (source only; not re-uploaded). | `infra/vehicle-connect-domain/site/index.html` | — |
| D15 | Product naming: "NexCort Vehicle Connect" under "iQ Vision". No repo-wide rename. | docs and new code only | — |

## Flag migration note
Earlier drafts and the Tesla workstream used differently named flags. Superseded: `TESLA_INTEGRATION_ENABLED`, `TESLA_NATIVE_NOTIFICATIONS_ENABLED` (listed in `VC_SUPERSEDED_FLAG_NAMES`, never read).

Additions to the 18 approved flags (22 total in `VC_FLAG_NAMES`):

| Flag | Status | Role |
|---|---|---|
| `TESLA_LIVE_CAMERA_TECHNICALLY_VERIFIED` | **Approved** (2026-11-30) | Records that a Tesla-confirmed camera interface was independently verified. Separate from authorization and activation. |
| `VEHICLE_CONNECT_TESLA_PUBLIC_KEY_ENABLED` | **Pending founder approval** | Restriction-only switch for public-key hosting and partner registration. |
| `VEHICLE_CONNECT_TESLA_OAUTH_LINKING_ENABLED` | **Pending founder approval** | Restriction-only switch for Tesla OAuth account linking. |
| `TESLA_LIVE_HTTP_ENABLED` | **Pending founder approval** | Master switch for ANY outbound Tesla request. `false` means zero external calls. |

All four default OFF, are strict `true`/`1`, can only close a gate (never open one), and are listed in the env templates as `false`. If the three pending flags are not approved they must be removed from `VC_TESLA_INTEGRATION_FLAG_NAMES` and replaced by the approved flags; the gates would then rely on `VEHICLE_CONNECT_TESLA_ENABLED` plus the registry and approval record alone, and the "zero external calls until approved" guarantee would have to come from the approved registry states instead.

## Object Lock Governance — consequences (read before enabling)
- Enabling Object Lock on a bucket is **irreversible**; it can only be set at bucket creation (or by enabling on an existing versioned bucket via support-level flow) and cannot be removed.
- Locked versions cannot be deleted or have retention shortened by anyone except a principal with `s3:BypassGovernanceRetention`. Here that is only `BreakGlassEvidenceRole` (MFA to assume, alarm on every assumption; to be added in the staging plan).
- A mistaken retention period on a version cannot be corrected by the application. Retention periods therefore come only from an approved per-agency policy; there is no default.
- Bucket and account deletion are blocked while locked versions exist. Staging validation must use a throwaway bucket and expect that cleanup requires the break-glass role.
- Legal hold is per version and independent of retention; the purge service reads live state and treats `UNKNOWN` as blocking.
- Production bucket creation with Object Lock must not occur until this plan is approved (G-MEDIA / G-PROD).

## Parallel-work reconciliation (completed on `integration/vehicle-connect-tesla`)
The Tesla workstream was merged onto the platform implementation (commits `85c8abf3` snapshot, `74b2c1a3` merge of `feature/vehicle-connect-phase1`, plus the hardening commit that follows). Rules applied:

- The **platform** implementation is the base. Tesla code was ported onto it; nothing was kept in parallel.
- **One authoritative implementation per shared control**: one flag reader (`readVehicleConnectFlags`), one gate (`resolveVehicleConnectGate`), one approval record schema and workflow, one audit pipeline (`PlatformAuditWriter`), one adapter contract (`ManufacturerAdapter`, Tesla implementation `TeslaManufacturerAdapter`), one consent model.
- **Canonical naming** is `VehicleConnectX`. The `VcX` names remain only as `@deprecated` aliases in `platform/compat.ts` for in-flight branches. New code must not use them.
- Removed as duplicates: the Tesla-specific flag reader, `TeslaVehicleAdapter`, the Tesla-specific approval schema and the Tesla audit sink.
- `rapid-cortex-shared/vehicle-connect` now exports `platform` and `tesla` from one index.

## Remaining conflicts from the earlier draft (unchanged, informational)
C6 (`AuthorizationService.canPerform()` vs standalone Vision helpers — agency handler uses an injected `canUseVision`, to be bound to `canRequestVisionAccess`/`canViewVision` and a `vehicleConnect.*` permission in `packages/security`), C7 (role-nav / role-dashboard spec update when the dispatcher tab ships), C8 (`.cursorrules` says Next.js 14; code is 16.3.6), C9 (never edit `scripts/env-api-dev.sh`; it is live production), C10 (monorepo list update on first merge), C12 (template size: run `infra-template-size-check.sh` before wiring into `template.yaml`), C13 (GuardDuty/SCP state in the Org management account must be verified before deploy), C15 (DNS ownership verified by the completed domain bootstrap).
