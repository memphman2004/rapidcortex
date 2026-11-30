# NexCort Vehicle Connect (iQ Vision) — Phase 0: Assessment, Architecture and Implementation Plan (v3)

> **v3:** Phase 0 decisions accepted ([ADR-VC-007](./adr/ADR-VC-007-proposed-additional-policy-exceptions.md)); Phase 1 status, corrected costs and revised gates are in **§25**. Sections 1–24 are the design of record and are not repeated.

**Status:** DRAFT v2 for review, incorporating the six approved decisions ([ADR index](./adr/README.md)). No code, infrastructure, DNS, secrets or deployments have been created or changed. Account `158961537080` only; nothing touches `621957412915`.
**Tagline:** Connected Vehicles. Safer Communities.

## Changes from v1
| Area | v1 | v2 |
|---|---|---|
| Participant identity | Proposed | **Approved** `VehicleConnectParticipantUserPool` (ADR-VC-001), step-up, session epoch, WAF |
| Portal | `apps/vehicle-connect-web` proposed | **Approved** `apps/vehicle-connect`, isolated cookies/CSP/CloudFront (ADR-VC-002) |
| Tenancy | Exception proposed | **Approved**; key patterns aligned to your recommendation; bridge service + IAM boundaries (ADR-VC-003) |
| Flags | Simulation default ON in non-prod | **All default OFF**; layered gate, kill switches, approval records (ADR-VC-004) |
| Malware | GuardDuty vs ClamAV | **GuardDuty**; full isolated ingestion workflow and 12 security states (ADR-VC-005) |
| SMS | Mock first | **Own sender/campaign/opt-out list; no fallback**; dev inbox (ADR-VC-006) |
| Correction | Said client-declared SHA-256 is verified via S3 checksum | **Wrong for multipart** (S3 SHA-256 multipart checksums are composite). Server streams the exact object version to compute the authoritative SHA-256 |
| Correction | Pre-scan magic-byte check | **Removed**: nothing reads object bytes before a clean scan tag; signature validation runs after `SCAN_PASSED` |
| New | — | 17 additional policy conflicts ([ADR-VC-007](./adr/ADR-VC-007-proposed-additional-policy-exceptions.md)), go-live gates, IAM boundary design |

---

## 0. What I verified and what I did not

**Verified by reading source:** live video, caller media intake, pre-arrival SMS and opt-out, Rapid Vision consent/authz, Live Assist adapter pattern, Nest citizen enrollment, Cognito pool definition, ALS/AVL, entitlements, audit schema and repository, responder authz, feature-flag mechanics, SAM stack layout, Next.js version, web ECS template, stage naming.

**Not verified / not done**
- No build, tests, or AWS CLI/API calls were run. Nothing was deployed.
- Greps were limited to `apps/api/src`, `packages`, `infra/nested`, `apps/web/app`, `apps/web/lib` (slow volume). A full-repo search found no existing Vehicle Connect code.
- Not read yet: add-on/monetization entitlement code, WebSocket realtime stack, `stack-app-sam-features.yaml`, agency `config` shape (follow-ups P0-F1…F3).
- **Tesla claims are unverified** (Fleet API, telemetry, virtual keys, public-key hosting, pricing, emergency-use terms). Re-verify against Tesla's current docs and the founder's written authorization before any Phase 2 work.
- **GuardDuty and Cognito feature/limit/price statements come from my general knowledge, not current AWS docs or this account's state.** The pre-deployment verification list is in [ADR-VC-005](./adr/ADR-VC-005-malware-scanning-guardduty.md) and §17.3.
- **Prices in §17 are estimates**, not pulled from the pricing API.

---

## 1. Current-state repository assessment

| Area | Finding | Evidence |
|---|---|---|
| Existing Vehicle Connect code | None | repo search |
| Naming collisions | `apps/api/src/connect/*` is ONVIF/RTSP source access; `emergency-connect` shared module; marketing `/connect/nest`. New code uses `vehicle-connect` naming everywhere | `apps/api/src/connect/connect-types.ts`, `nest-oauth.ts` |
| Adapter precedent | Live Assist `BodyCameraProvider`: capability manifests, `PENDING_VENDOR_AUTHORIZATION`, never-throw `BodyCameraResult<T>`, synthetic provider | `apps/api/src/live-assist/providers/*` |
| Public participant precedent | Nest citizen enrollment: HMAC incident consent tokens, bounding-box + haversine, never Scan; but long-lived lat/lng in agency-linked rows | `integrations/cameras/nest-*.ts` |
| Caller media | Token-hash records, versioned consent field, presigned PUT, TTL, retention/legal-hold fields. **Single PUT, 200 MB cap, no multipart, no malware scan** | `packages/shared/src/media/incident-media.ts` |
| Malware scanning | **None** in `apps/api/src`, `infra/nested`, `packages`; no GuardDuty resources in templates | grep |
| Live video | KVS WebRTC, caller master / dispatcher viewer, heartbeat, expiry; `LiveVideoSession` tied to `callerPhone` — reference, don't overload | `packages/shared/src/media/live-session.ts` |
| Rapid Vision | Per-session token consent, no versioned ledger; audit types `VISION_CONSENT_*`, `VISION_ACCESS_REVOKED` | `handlers/rapid-vision/consent.ts` |
| Vision RBAC | `canViewVision`, `canRequestVisionAccess`, … standalone helpers | `packages/shared/src/rapid-vision/authz.ts` |
| Identity | Single pool: admin-create-only, MFA ON, advanced security ENFORCED, Retain, CAD trust source | `stack-app-sam.yaml` ~L1599 |
| SMS | Factory falls back to shared pool; opt-out check uses shared `Default` list and is **fail-open**; `+13198358230` belongs to Pre-Arrival | `lib/smsFactoryEnv.ts`, `pre-arrival/optout.ts` |
| Location | ALS tracker is for agency responder units | `location/tracker.ts` |
| Audit | `AuditRepository` is agency-scoped (`agencyId-createdAt-index`) | `repositories/auditRepository.ts` |
| Retention | `RetentionPolicyService` is a stub (purge TODO) | `packages/security/src/retention-policy-service.ts` |
| Session revocation precedent | `sessionEpoch` compare in responder authz | `field/responder/authz.ts` |
| Entitlements | 4-product union on agency record; Vision add-on mechanism unread | `packages/shared/src/entitlements/products.ts` |
| Web | **Next.js 16.3.6 / React 19.2.4**; `AGENTS.md` mandates reading bundled docs; large role-aware `middleware.ts`; workspaces `apps/*`,`packages/*` | `apps/web/package.json`, root `package.json` |
| Hosting patterns | `infra/web-ecs-fargate.yaml` (VPC, ECS cluster/service, ALB, TG), `web-ssr-infra-template.yaml` (CloudFront), `web-hosting-template.yaml` | `infra/` |
| Optional-module pattern | Loadout and Live Assist: own data + app stacks, own role, parent `Include…NestedStack` default `"false"` | `infra/nested/template.yaml` |
| Stage semantics | `DeploymentStage ∈ [dev, staging, prod, pilot]`; **`dev` = live production** | `.cursorrules`, `template.yaml` |
| Template size | Root `infra/nested/template.yaml` ~245 KB (already over 200 KB proxy) | `ls -la` |

---

## 2. Reusable service inventory

| Directive item | Reuse | Where | Gap |
|---|---|---|---|
| Cognito | Patterns only | pre-auth/post-confirm style | New participant pool |
| API Gateway / Lambda | Yes (new functions) | agency JWT authorizer reused for agency routes | Second authorizer for participants; new route (C2) |
| DynamoDB patterns | Yes | `ddb` in `baseRepository`, token-hash lookup, TTL, retention keys | New tables |
| SMS | Abstraction only | `smsProviderFactory` provider layer | Dedicated wrapper, opt-out list, no fallback |
| Caller media intake | Concepts | token hash, consent version fields | Multipart, GuardDuty pipeline, hashing |
| Live streaming | Yes (Phase 3) | `kinesisWebRtcService`, KVS bundle | `VehicleMediaSession` |
| iQ Vision / Responder UI | Yes | `components/rapid-vision/*`, `responder-incident-dashboard.tsx` | New tab/cards |
| CAD / incidents | Read only | `incidentRepository` | No CAD write-back |
| Location | Partly | Amazon Location client/geofence for jurisdiction | Participant cell index |
| Audit | Agency events yes | `AuditRepository` | Platform audit table (C4) |
| Tenant isolation | Agency domain yes | `TenantAccessGuard` | Participant exception (ADR-VC-003) |
| Entitlements / flags | Mechanics yes | `readAgencyEntitlements`, `env.ts` | Default-off variant, layered gate |

---

## 3. Proposed architecture

### 3.1 Principles
1. Two data domains, one mediating **Bridge** service.
2. Agencies never query the participant network; they see counts and anonymous recipient states.
3. Capabilities are data; enforcement wrapper is mandatory.
4. Simulation is isolated (`SIM#` key prefix, hard stage guard).
5. Dark by default: flags OFF, `IncludeVehicleConnectNestedStack="false"`, staging only, no DNS.
6. Nothing reads untrusted object bytes before a clean scan tag.

### 3.2 System diagram
```mermaid
flowchart TB
  subgraph Portal["apps/vehicle-connect  (own CloudFront + WAF + ECS service)"]
    PWA["Portal / PWA (BFF, __Host- cookies)"]
  end
  subgraph Ident["Participant identity"]
    POOL["VehicleConnectParticipantUserPool"]
  end
  subgraph PlatformDomain["Platform domain (no agencyId)"]
    PAPI["Participant API Lambda\n/api/vehicle-connect/public/*"]
    PT[("vc-participants\nvc-vehicle-cells\nvc-registry\nvc-participant-audit")]
    NOTIF["Notifier"]
  end
  subgraph Bridge["Mediator"]
    BR["Vehicle Connect Bridge\n(resolve token, respond, match,\nupload init/complete)"]
  end
  subgraph AgencyDomain["Agency domain (agencyId in PK)"]
    AAPI["VehicleConnectAgencyHttpFunction\n/api/vision/vehicle-connect/*"]
    AT[("vc-agency")]
    AUD[("AuditRepository")]
  end
  subgraph Media["Isolated media ingestion"]
    ING[("INGEST bucket")]
    GD["GuardDuty Malware Protection"]
    EB["EventBridge → SQS"]
    SRH["ScanResultHandler"]
    VAL["MediaValidator"]
    QUA[("QUARANTINE bucket")]
    EVI[("EVIDENCE bucket")]
  end
  DASH["iQ Vision → Vehicle Connect tab"]
  RESP["Responder Dashboard"]
  SMS["VC SMS sender / simulator"]

  PWA --> POOL
  PWA --> PAPI --> PT
  PAPI --> BR
  DASH --> AAPI --> AT
  AAPI --> BR
  BR --> AT
  BR --> PT
  BR --> NOTIF --> SMS --> PWA
  PWA -- "presigned multipart" --> ING
  ING --> GD --> EB --> SRH
  SRH -- THREAT --> QUA
  SRH -- CLEAN --> VAL --> EVI
  AAPI -- "presign GET if AVAILABLE" --> EVI
  AAPI -- grant --> RESP
  AAPI --> AUD
  BR --> AUD
```

### 3.3 Code locations
| Concern | Location |
|---|---|
| Shared types, Zod, state machines, gate resolver, authz, token helpers | `packages/shared/src/vehicle-connect/` |
| Permissions and role matrix entries | `packages/security` (C6) |
| Adapters, bridge, notifier, scan adapters | `apps/api/src/vehicle-connect/` |
| Handlers | `apps/api/src/handlers/vehicle-connect/{public,agency,bridge,media,admin,system}/` |
| Participant portal | `apps/vehicle-connect` |
| Dispatcher / responder UI | `apps/web/components/rapid-vision/vehicle-connect/`, `components/responder/vehicle-connect/` |
| Stacks | `infra/nested/stack-data-layer-vehicle-connect.yaml`, `stack-app-sam-vehicle-connect.yaml`, plus hosting template for the portal |
| Scripts | `scripts/deploy-vehicle-connect.sh`, `scripts/check-vehicle-connect-flags.sh` |
| Docs | `docs/vehicle-connect/` |

---

## 4. Manufacturer adapter specification

Modeled on `BodyCameraProvider`. Every method takes an `AdapterContext`; every method returns `VehicleResult<T>` (unsupported is data, not an exception). Adapters are only reachable through `createEnforcedAdapter(...)`.

```typescript
export interface AdapterContext {
  manufacturer: ManufacturerId; participantId: string; connectionId: string | null;
  vehicleId: string | null; environment: "production" | "simulation";
  agencyId: string | null; requestId: string | null; recipientId: string | null; now: () => Date;
}
export type VehicleUnsupportedCode =
  | "CAPABILITY_NOT_SUPPORTED" | "CAPABILITY_NOT_AVAILABLE" | "MANUFACTURER_APPROVAL_REQUIRED"
  | "FEATURE_DISABLED" | "KILL_SWITCH_ACTIVE" | "CONSENT_REQUIRED" | "AUTHORIZATION_REQUIRED"
  | "VEHICLE_OFFLINE" | "PROVIDER_ERROR";
export type VehicleResult<T> =
  | ({ supported: true } & T)
  | { supported: false; code: VehicleUnsupportedCode; manufacturer: ManufacturerId; capability: string; message: string };
// Methods: getCapabilities, initiateAuthorization, handleAuthorizationCallback, refreshAuthorization,
// revokeAuthorization, listVehicles, getVehicleStatus, getVehicleLocation, subscribeToTelemetry,
// getAvailableCameras, listAvailableRecordings, requestRecordedFootage, requestLiveStream,
// terminateMediaSession  — all (ctx, …) => Promise<VehicleResult<…>>
```

**Enforcement order (all must pass):** `resolveVehicleConnectGate` (flags hierarchy + env + runtime + agency + kill switches) → registry capability state → **active manufacturer approval record** (emergency operations) → agency entitlement/region → consent (incident-scoped for media) → participant/vehicle ownership. Failure returns `supported:false` and audits.

**Phase 1 adapters:** `ManualVehicleAdapter` (participant-reported location labeled `independently_reported`; manual upload only), `MockVehicleAdapter` (simulation only; every payload `isSimulated:true`), `TeslaVehicleAdapter` (scaffold; no network code in Phase 1; returns approval/feature-disabled results). CI test: zero outbound HTTP from Tesla adapter when flags off; no undocumented Tesla endpoints in the repo.

Tesla prerequisites (OAuth, redirect URI on the portal domain, partner domain registration, public-key hosting path, region base URL, virtual-key pairing, telemetry server on Fargate/NLB in Phase 2) go in `TESLA-INTEGRATION-PREREQUISITES.md`, **all marked "verify against current Tesla docs"**. Tesla secrets only in Secrets Manager under `rapid-cortex/vehicle-connect/tesla`.

## 5. Manufacturer capability registry
States: `unsupported | pending_investigation | pending_manufacturer_approval | development | testing | available | temporarily_unavailable | disabled`. Capabilities: accountLinking, vehicleDiscovery, gpsLocation, parkedStatus, fleetTelemetry, liveExteriorVideo, recordedVideoRetrieval, multipleCameraAngles, nativeVehicleNotifications, manufacturerAppNotifications; plus emergency-use authorization (separate **approval record**, ADR-VC-004), geography, hardware compatibility, approval date, documentation reference.

`isCapabilityFunctional(state, environment)` is the only UI/server gate: `available` → functional; `development`/`testing` functional only in simulation with a visible SIMULATED/TEST badge; everything else renders an explanation, never an enabled control. Phase 1 values: Tesla all `pending_*`; Manual: location (participant-reported), recorded upload and multi-angle upload `available`; Mock: `testing` in simulation.

---

## 6. API specifications
All routes `/api/…`, HTTP API v2, Zod from `packages/shared`, correlation headers, typed 400s, idempotency keys on creating POSTs. `agencyId` is never taken from the URL as authority.

### 6.1 Participant — `/api/vehicle-connect/public/*` (participant authorizer)
| Route | Purpose | Step-up |
|---|---|---|
| `POST /participants` (post-confirm hook) | Create profile (idempotent on `sub`) | |
| `GET/PATCH /participants/me` | Profile, notification prefs | |
| `POST /participants/me/phone/start|confirm` | Phone verification (auth sender or dev inbox) | |
| `GET/POST /vehicles`, `PATCH/DELETE /vehicles/{id}` | Enrollment | |
| `GET /manufacturers` | Registry view | |
| `POST /manufacturers/{id}/connect/start`, `GET …/callback` | Account linking (`FEATURE_DISABLED` in Phase 1) | **Yes** |
| `GET/POST /consents`, `POST /consents/{id}/revoke` | Versioned ledger | revoke-all: **Yes** |
| `PUT /vehicles/{id}/location` | Participant-reported, user-initiated | location-permission change: **Yes** |
| `GET /requests`, `GET /requests/by-token` | List; resolve secure link | |
| `POST /requests/{recipientId}/respond` | accept / decline / report | live camera: **Yes** |
| `POST /requests/{recipientId}/uploads` → `…/{evidenceId}/parts` → `…/complete` | Multipart upload (bridge-mediated) | |
| `POST /requests/{recipientId}/revoke` | Stop sharing | |
| `GET /sharing-history` | History | |
| `POST /account/withdraw`, `DELETE /account` | Withdraw / delete | **Yes** |

### 6.2 Agency — `/api/vision/vehicle-connect/*` (agency JWT authorizer; `VehicleConnectAgencyHttpFunction`, pending C2)
`GET incidents/{id}/eligibility`, `POST incidents/{id}/requests`, `POST requests/{id}/preview|submit|authorize|terminate`, `GET requests/{id}`, `GET incidents/{id}/requests`, `GET requests/{id}/evidence`, `POST evidence/{id}/view-token`, `POST evidence/{id}/share`, `POST evidence/{id}/revoke-share`, `GET|PUT config`. Gates: `vehicleConnect.*` permissions via `AuthorizationService.canPerform` (C6).

### 6.3 Responder `/api/field/vehicle-connect/*`; 6.4 Platform admin `/api/rc-admin/vehicle-connect/*`
Responder: list grants, mint short-lived playback URL (assignment re-verified each time, playback audited). Admin (`rcsuperadmin`, `rcadmin`): registry, approval records (dual control, `rcsuperadmin` only), flags/kill switches, entitlements, limits, retention, metrics, abuse queue.

### 6.5 Cross-cutting
WAF + application rate limits (TTL counters), responses never contain other participants' identifiers, structured logs without tokens/PII/CAD.

---

## 7. Authentication and authorization design
Full decision text: ADR-VC-001. Summary of structural guarantees:
1. Different issuer, client and authorizer; participant tokens fail on every agency route and vice versa.
2. Participant claims never resolve to a role (`normalizeSessionRole` negative test); participants are not `UserContext`, never pass through `AuthorizationService`.
3. Validated per request: issuer, client ID, `token_use=access`, expiry, group, `custom:principal`, `sessionEpoch`, scopes; step-up uses `auth_time` recency.
4. Suspension, deletion, global sign-out, epoch bump all take effect on the next call.
5. Secure link (`/r/{token}`): 256-bit token, SHA-256 only stored, single recipient/request, TTL default 30 min (max 24 h), **requires the enrolled participant's session** (or step-up), conditional-write transitions, expired/terminated ⇒ 410.

### 7.1 Agency RBAC
New `vehicleConnect.*` permissions (view, request, authorize, review media, share media, admin) in `packages/security`, added to the role matrix with tests. Defaults: view — dispatcher, supervisor, agencyadmin, agencyit, analyst, auditor, command, vertical view roles; request — dispatcher, supervisor, agencyadmin, command, vertical supervisory roles; authorize — dispatcher/supervisor per agency config (supervisor co-sign mandatory for exceptions); review/share — dispatcher, supervisor (agencyadmin review); admin — agencyadmin. `rcitadmin` has none; `rcsuperadmin` platform-wide. Required tests: wrong role ⇒ 403, cross-agency ⇒ denied, participant JWT on agency route ⇒ rejected, product-vertical roles still blocked from PSAP routes, dashboard sections per role.

### 7.2 IAM permission boundaries
A single **`VehicleConnectPermissionBoundary`** managed policy attached to every Vehicle Connect role. Allow-list only; explicit denies for everything else.

**Boundary denies (non-exhaustive):** any DynamoDB action on non-Vehicle-Connect tables except an enumerated read/write list of existing tables (incidents read, agencies read, audit `PutItem`); any `cognito-idp:*` on the agency pool; `sms-voice:*` with any origination identity or configuration set other than Vehicle Connect's; `secretsmanager:GetSecretValue` outside `rapid-cortex/vehicle-connect/*`; `kms:Decrypt|GenerateDataKey` outside Vehicle Connect keys; `events:PutEvents` outside the account/approved bus (RULE 12: nothing to `621957412915`); `sts:AssumeRole` to other accounts; S3 on non-Vehicle-Connect buckets.

| Role | Allowed | Explicitly not allowed |
|---|---|---|
| ParticipantApi | `vc-participants` rw, `vc-vehicle-cells` write (location report), `vc-registry` read, invoke Bridge, `vc-participant-audit` put, participant-PII KMS | `vc-agency`, evidence/ingest buckets, SMS send |
| AgencyApi | `vc-agency` rw (own agency keys), `vc-registry` read, incidents/agencies read, audit `PutItem`, invoke Bridge (preview/match), evidence presign GET (tag condition), SQS send (notify) | `vc-participants`, `vc-vehicle-cells`, PII KMS key, ingest/quarantine buckets |
| Bridge | `vc-agency` rw, `vc-participants` read (consent/vehicle ownership), `vc-vehicle-cells` read, ingest presign + multipart completion, SQS send | PII KMS decrypt, evidence read, SMS send |
| Notifier | `vc-participants` read + PII decrypt, `vc-agency` update delivery attrs only, SMS send (VC identity+config set), SES | evidence, ingest |
| MediaScanHandler | ingest `GetObjectTagging`/version reads, quarantine put, `vc-agency` update scan attrs | evidence write, participants |
| MediaValidator | ingest GetObject **only when tag = NO_THREATS_FOUND**, evidence put (sets `vc-state`), `vc-agency` update validation attrs | participants, quarantine read |
| Sweepers / KillSwitch | per-agency queries on sparse status GSIs, terminate/revoke actions | participant PII |
| RcAdminApi | `vc-registry` rw, `vc-participant-audit` put | evidence read |
| GuardDutyMalwareProtectionRole | per AWS requirements, scoped to the ingest bucket and its CMK | everything else |

`dynamodb:Attributes` conditions prevent the participant/bridge roles from writing `securityState`. Per rule: explicit ARNs (no `*` for fine-grained services), statement-level `!If` only (never `AWS::NoValue` inside `Resource:`), then run `check-iam-novalue-resources.py` and `check-iam-managed-policy-sizes.py --headroom 512`. A static test parses the built template and fails if an agency role references participant resources.

---

## 8. Data model and DynamoDB access patterns

Tables `rapid-cortex-vc-{name}-{stage}`, `DeletionPolicy: Retain`, PITR, SSE-KMS, field-level encryption (KMS data keys) for phone/email/VIN/precise location. New tables in `stack-data-layer-vehicle-connect.yaml`. Simulation rows use `SIM#` key prefixes.

### 8.1 Tables
| Table | Domain | Keys |
|---|---|---|
| `vc-participants` | Platform | `PK=PARTICIPANT#{id}`; `SK=PROFILE`, `VEHICLE#{vid}`, `CONN#{mfr}`, `CONSENT#{type}#{iso}` (append-only), `NOTIFPREF`. GSIs: `ByCognitoSub`, `ByPhoneHash` |
| `vc-vehicle-cells` | Platform | `PK=CELL#{geohash5}`; `SK=VEHICLE#{vid}`; attrs: location class, rounded lat/lng, accuracy, observedAt, parked, denormalized eligibility flags; **TTL 2 h**, no history |
| `vc-registry` | Platform | `PK=MFR#{id}` `SK=CAPABILITIES|APPROVAL#{n}`; `PK=FLAGS` `SK=GLOBAL|MFR#{id}|KILL#{scope}` |
| `vc-participant-audit` | Platform | `PK=SUBJECT#{participantId|PLATFORM}`, `SK=AUDIT#{iso}#{id}` (C4) |
| `vc-agency` | Agency | `PK=AGENCY#{agencyId}`; `SK=REQUEST#{rid}`, `REQUEST#{rid}#RECIPIENT#{id}`, `REQUEST#{rid}#EVENT#{iso}#{n}`, `EVIDENCE#{eid}`, `EVIDENCE#{eid}#COC#{n}`, `GRANT#{gid}`, `VC_CONFIG`. GSIs: `ByIncident`, `ByRequest`, `ByTokenHash` (sparse), `ByAgencyStatus` |
| `vc-rate-limits` | Platform | counters with TTL |
| `vc-dev-inbox` | Simulation only | SMS/email simulator inbox with TTL; table exists only where simulation is permitted |

### 8.2 Access patterns
| ID | Pattern | Index / key | Caller | Notes |
|---|---|---|---|---|
| AP-P1 | Participant profile | `PARTICIPANT#id / PROFILE` | ParticipantApi | id from verified token mapping, never URL |
| AP-P2 | Vehicles, consents | `PK` + `begins_with(SK)` | ParticipantApi, Bridge | ledger reduction in code |
| AP-P3 | Phone dedupe/abuse | `ByPhoneHash` | ParticipantApi | hash only |
| AP-P4 | Nearby vehicles | `CELL#gh5` × 9 neighbors | Bridge matcher only | haversine post-filter; no scan |
| AP-P5 | Delete account | `PK` query | deletion workflow | cascades Secrets Manager, Cognito |
| AP-A1 | Get request (+children) | `AGENCY#a / begins_with(REQUEST#r)` | AgencyApi, Bridge | |
| AP-A2 | Requests for incident | `ByIncident` | AgencyApi | key condition includes agencyId |
| AP-A3 | Resolve secure link | `ByTokenHash` | Bridge (XB-1) | returns agency/request/recipient ids only |
| AP-A4 | Evidence by id / by request | `AGENCY#a / EVIDENCE#e`, `ByRequest` | AgencyApi, media roles | |
| AP-A5 | Scan result → evidence | parse `agencyId`/`evidenceId` from server-assigned key, `GetItem`, verify stored key+version+etag | ScanResultHandler | never trust event content alone |
| AP-A6 | Expiry/timeout sweeps | `ByAgencyStatus` per enabled agency | Sweepers | **per agency**, never cross-agency in one pass |
| AP-A7 | Grants | `GRANT#…` with TTL | AgencyApi, Responder | |

### 8.3 Cross-boundary operations (all in the Bridge, each with app-layer authorization)
XB-1 resolve link → participant+request binding; XB-2 respond (accept/decline) → consent + state; XB-3 matching → consented cells only → recipient rows with encrypted pseudonymous participant refs; XB-4 notification dispatch → Notifier (PII decrypt) after gate; XB-5 upload init/complete; XB-6 revoke cascade; XB-7 deletion cascade. Every XB op audits to both the agency audit (no PII) and the participant audit.

### 8.4 Retention
Location rows 2 h TTL; recipient/token rows TTL after expiry + grace; evidence follows agency policy and legal hold. `RetentionPolicyService` is a stub, so Vehicle Connect implements S3 lifecycle, DynamoDB TTL, legal-hold checks and an audited purge job (C14, **gate for real uploads**).

---

## 9. Consent management
Types: enrollment, manufacturer_authorization, vehicle_location, sms_notifications, email_notifications, browser_notifications, recorded_footage_share*, live_camera_share*, responder_distribution* (*incident-scoped). Append-only ledger; version, text hash, scope, expiry, IP/UA hashes. Enrollment ≠ camera access; recorded ≠ live. Revocation: writes revoke record, terminates sessions, voids upload sessions and grants for future access; collected evidence follows retention/legal hold (stated in UI). SMS consent is separate from Pre-Arrival, requires a verified number, STOP/HELP mirrored from the carrier. Consent-version bump forces re-consent.

## 10. Geospatial matching
Triggered only by a dispatcher `preview`/`submit`. Inputs: incident coordinates (`cadCoordinates` → `callerLocationLat/Lng`), `cadLocationConfidence`, `cadJurisdiction` + geofence check, agency radius (250 ft … 1 mi, agency-defined within platform max). geohash5 3×3 → haversine → predicates: active enrollment, current consents, allowed location class (`manufacturer_verified`, `independently_reported`; `participant_device` only by explicit agency+participant opt-in and labeled; `simulated` only in simulation), freshness (≤15 min default), accuracy, parked (unknown ineligible unless agency allows), capability **available** per registry, approval record, jurisdiction/region, notification preference, frequency caps, prior decline, abuse cooldown. Dispatcher receives counts and reason histogram only. Phase 1: user-initiated "I'm parked here" reports and simulated vehicles; no continuous tracking, no phone-derived vehicle location.

## 11. Public portal design (`apps/vehicle-connect`)
Per ADR-VC-002. Pages: landing, create account, sign in, verify email, verify mobile, register vehicle, connect manufacturer (registry-driven availability), my vehicles, notification preferences, privacy & consent, active requests, sharing history, account settings, withdraw, delete, `/r/{token}` request page, dev-only inbox (simulation). PWA shell only; web-push needs VAPID and (on iOS) an installed PWA, so SMS remains primary. Request page: verified agency name, expiry, safety copy, per-capability options via `isCapabilityFunctional`, per-incident consent, decline/stop/report, retention explanation, cabin-audio warning for uploads (C17). Isolation: host-only `__Host-` cookies, strict CSP, own CloudFront+WAF, no `apps/web` imports (lint + CI), nothing from CAD/agency present in the bundle.

## 12. Feature flags
See ADR-VC-004 for the complete flag list, hierarchy, layers, approval-record rule, kill switches and audit. Implementation: `featureEnabledStrict()` (api) and strict `envFlag` (web) returning false on missing/invalid; `resolveVehicleConnectGate()` is the only decision point; matrix tests cover every parent/child, agency and manufacturer restriction, kill-switch propagation, "flag without approval record never enables Tesla", and "simulation refuses to run on dev|prod|pilot".

## 13. State machines
Request, recipient, media-session machines as in v1 (transition tables in `packages/shared`, conditional writes, `EVENT#` rows, audit). **Media security states** (ADR-VC-005): `UPLOAD_PENDING → UPLOADED → SCAN_PENDING → SCANNING → SCAN_PASSED → VALIDATION_PENDING → AVAILABLE`, plus `THREAT_DETECTED → QUARANTINED`, `SCAN_FAILED`, `SCAN_UNSUPPORTED`, `REJECTED`. Property tests: no write outside the table; terminal states absorbing; `AVAILABLE` unreachable without both a clean scan record and a validation record for the same version.

## 14. Media ingestion workflow (recorded video)
1. **Issue** (Bridge): checks identity, request ACTIVE, recipient ACCEPTED, incident+media-type consent, flags/kill switch, file count/size/type declarations → evidence row `UPLOAD_PENDING`, server-chosen key `ingest/{agencyId}/{requestId}/{evidenceId}/{n}`, multipart upload created, presigned part URLs (≤15 min).
2. **Upload** direct to ingest bucket; no tagging headers; overwrite denied.
3. **Complete** (Bridge, not client): `CompleteMultipartUpload`, record `versionId`, `etag`, size (sum of parts ≤ cap) → `UPLOADED` → `SCAN_PENDING`; `SCANNING` with a scan SLA timer.
4. **GuardDuty** scans the new version and tags it. EventBridge → SQS → **ScanResultHandler** verifies bucket/key/version/etag against the evidence row **and** re-reads the version's tag; both must agree.
5. Clean ⇒ `SCAN_PASSED`. Threat ⇒ `THREAT_DETECTED` → copy exact version to quarantine → delete from ingest → `QUARANTINED` → security alarm. Unsupported / failed / access-denied / missing / timeout ⇒ `SCAN_UNSUPPORTED` / `SCAN_FAILED` (blocked).
6. **MediaValidator** (only after `SCAN_PASSED`, IAM-conditioned on the clean tag): magic-byte signature, container/codec allow-list via `ffprobe` in a no-egress container, duration/resolution limits, audio-track detection, **streaming SHA-256 of the exact version**, compare client hash if supplied ⇒ `VALIDATION_PENDING → AVAILABLE | REJECTED`.
7. **Promote**: copy that version to the evidence bucket (evidence CMK), tag `vc-state=available`, re-verify size/hash, append chain-of-custody rows, delete from ingest.
8. **Access**: presign GET, responder grants, any playback/download/transcode require `AVAILABLE` + tag + approved version ID. Sweepers fail items stuck in `SCAN_PENDING/SCANNING` (default 15 min, scaled by size) to `SCAN_FAILED`.
Originals are preserved; derived previews are separate keys, created only post-`AVAILABLE`.

**Live video (Phase 3):** designed, disabled. `VehicleMediaSession` references a KVS channel (not `LiveVideoSession`); explicit `live | delayed_live | recently_recorded | historical | simulated` source classes (recorded can never be `live`); exterior-only camera enum; smartphone video labeled "Phone camera — not a vehicle camera."

## 15. Dispatcher dashboard / 16. Responder integration
As v1: Vehicle Connect tab inside iQ Vision (composer with eligibility and exact notification preview, request monitor with counts and anonymous rows, media review showing only the five approved labels, share-to-responders, class-labeled map, integration health, terminate). Responder cards per grant with short-lived, assignment-verified, audited playback; no PII, no accounts, no unshared media.

---

## 17. AWS infrastructure and operating cost

### 17.1 Resources
| Resource | New / reuse | Justification |
|---|---|---|
| Participant Cognito pool + client(s) + triggers | New | ADR-VC-001 |
| Tables (§8), 3 S3 buckets, 5 KMS keys (participant PII, evidence, ingest, quarantine, tables) | New | Isolation |
| GuardDuty Malware Protection plan (ingest bucket) | New | ADR-VC-005 |
| EventBridge rule + SQS queues/DLQs | New | Scan results, notify, sweepers, kill-switch fan-out |
| Lambdas: participant API, agency API, bridge, notifier, scan handler, validator (container image), sweepers, kill-switch, admin, authorizer helpers | New | Role separation |
| HTTP API route(s)/authorizers | New in new stack | C2 |
| Portal: separate ECS service + target group + ECR repo; dedicated or shared ALB; separate CloudFront + WAF | New | ADR-VC-002 |
| SMS: dedicated origination identity, configuration set, opt-out list | New (founder registers) | ADR-VC-006 |
| Secrets Manager (Tesla placeholders, BFF client secret, token HMAC) | New secrets | |
| WAF (portal ACL, Cognito association) | New | Abuse prevention |
| ECS telemetry server + NLB | **Not now** (Phase 2) | |
| Amazon Location tracker/geofences for participants | Not used | |

### 17.2 Estimated monthly cost (order-of-magnitude)
**Assumptions:** one agency, 2,000 participants, 30 requests/month, ~150 recipients/request (~4,500 notification SMS), ~270 uploads/month averaging 300 MB (~80 GB scanned), 240 GB retained, no live video.

| Item | Production pilot | Staging (always on) |
|---|---|---|
| Notification SMS (~$0.011/segment all-in) | ~$50 | $0 (simulator) |
| Phone-verification SMS (steady state; first month onboarding ~+$35 one-time) | ~$2 | $0 |
| 10DLC campaign recurring (one-time vetting extra; a second registration may be needed, C16) | ~$10 | — |
| GuardDuty malware scanning (~$0.60/GB scanned, verify) | ~$48 | ~$1 |
| Validation compute (hash + ffprobe) | ~$4 | ~$1 |
| S3 (ingest transient, evidence, quarantine, requests, copies) | ~$8 | ~$1 |
| DynamoDB on-demand | ~$7 | ~$2 |
| Lambda + API Gateway + SQS + EventBridge | ~$8 | ~$2 |
| Cognito (within free tier at this scale; passkey-capable tier to verify; Plus-tier threat protection ~$0.02/MAU not recommended) | ~$0 | ~$0 |
| WAF ACL + rules (+~$10 if Bot Control added) | ~$12–22 | ~$8 |
| CloudFront + Route 53 + ACM | ~$6 | ~$3 |
| Portal ECS Fargate (prod 2 × 0.5 vCPU/1 GB; staging 1 task) | ~$36 | ~$18 |
| ALB (dedicated; ~$0 incremental if shared with another service) | ~$20 | ~$20 |
| KMS (≈5 keys) + Secrets Manager | ~$7 | ~$7 |
| CloudWatch logs/alarms | ~$6 | ~$3 |
| **Total** | **≈ $190–260** | **≈ $45–70** (≈ $30–50 if tasks scaled to zero when idle) |
Local/automated tests: $0. Phase 2 adds telemetry on Fargate + NLB (~$55–90) and any Tesla API fees (**unknown; confirm in Tesla terms**). Phase 3 live KVS WebRTC is low per session (signaling, TURN minutes, optional ingest). Cost controls: per-agency SMS/storage caps, per-participant caps, cost widgets in the admin dashboard.

### 17.3 Pre-deployment verification list (not yet done)
GuardDuty Malware Protection: availability, org/SCP interaction (Org management account), object-size and archive limits vs our caps, KMS compatibility, versioned/multipart behavior, event schema, scan latency for multi-GB files, quotas, price. Cognito: tier for passkeys and pre-token V2, WAF association, pricing. S3 conditional writes with presigned multipart. SMS: identity/config-set/opt-out IAM resource types. DNS: zone ownership for `nexcortiq.us`. Run `infra-template-size-check.sh`, `sam validate --lint` per template, IAM scripts.

---

## 18. Privacy and security threat model

| # | Threat | Mitigation |
|---|---|---|
| T1 | Unauthorized vehicle tracking | Latest point only, 2 h TTL, no history, request-triggered matching only, counts only to agencies, audited reads |
| T2 | Unrestricted camera access | Registry + enforcement wrapper + approval records; incident- and media-type consent; interior cameras unrepresentable |
| T3 | Cross-agency exposure | `AGENCY#` keys, IAM separation, per-request pseudonymous participant refs, per-agency sweepers |
| T4 | Participant PII leak to agencies | Agency roles lack table and KMS access; field-level encryption; no directory API; minimal post-accept disclosure |
| T5 | Request impersonation / phishing | Verified agency name, session-bound links, short TTL, "report suspicious request", no incident details in SMS |
| T6 | Link replay/forwarding | Hash-only token, recipient binding, session or OTP step-up, conditional transitions |
| T7 | Registration abuse / enumeration / credential stuffing | WAF rate + Bot Control/CAPTCHA, pre-sign-up checks, generic errors, step-up, suspension |
| T8 | Account takeover leading to camera sharing | Step-up for linking/location/live, session epoch, email notification on sensitive changes |
| T9 | Cookie/subdomain attacks | Host-only `__Host-` cookies, no shared domain cookies, strict CSP, HSTS, no dangling DNS (records created only via approved IaC) |
| T10 | Malicious upload (malware, polyglot, zip bomb, oversize) | Allow-lists, quarantine pipeline, GuardDuty, post-scan signature/codec validation in no-egress sandbox, caps |
| T11 | Scan bypass: tag spoofing, version swap (TOCTOU), unscanned object served | Tag-write denied to participants, version/etag binding, double check (event + tag), IAM tag conditions, evidence promotion only from verified version, presign gated on `AVAILABLE` + tag |
| T12 | Scan outage or silent failure | Missing result = unsafe, sweepers to `SCAN_FAILED`, alarms, dead-letter queues |
| T13 | Flag drift / tampering / unsafe enablement | Strict parsing, layered gate, deploy-time flag check, drift alarm, platform audit, approval record independent of flag |
| T14 | Kill switch failure | ≤5 s cache, evaluated on every request/heartbeat/presign, stream-driven fan-out, staging drills |
| T15 | SMS pumping / toll fraud / spam / TCPA | Verified numbers, per-participant/agency/platform caps, US-only destinations, fail-closed opt-out, dedicated list, no fallback sender |
| T16 | Confused deputy across the bridge | Every XB op re-authorizes participant, request, recipient, consent, flags; IDs from tokens/records, not input |
| T17 | Surveillance outside incidents | Dispatcher authorization, eligibility rules, sensitive-incident default exclusions, request expiry, rate limits, abuse review |
| T18 | Retaliation / safety (DV, covert ops) | Default-exclude nature codes/categories (`domestic_disturbance` etc.), supervisor-approved exceptions with reason, audit |
| T19 | Bystander/minor/cabin-audio privacy | Audio detection and warnings, dispatcher player muted by default, legal review (C17), retention + legal hold |
| T20 | Participant safety | "Respond only when safely parked. Do not approach." No location/travel prompts |
| T21 | AI/CJIS fence | No AI analysis of Vehicle Connect media in Phase 1; later requires `AI_FEATURE_AUTHORIZED` / `CJIS_AI_AUTHORIZED` |
| T22 | Approval-record forgery | Dual control, `rcsuperadmin` only, agreement hash, audited, expiry |

CJIS posture: aligned controls only; **no certification claim**. Formal threat assessment and legal review (participant terms, privacy notice, agency MOU, wiretap/recording law, bystanders, minors, deletion vs. evidence retention) are pre-deployment gates.

---

## 19. Testing strategy
- **Unit (Vitest):** state machines (request, recipient, media session, **media security**), consent reducer, eligibility, matching, capability renderer, enforcement wrapper, flag gate matrix, source-class refinement, token hash/replay, Zod schemas, default-off flags.
- **Auth:** wrong role ⇒ 403; cross-agency; participant JWT on every agency route and vice versa; `rcitadmin` denied; participant claims never become a role; step-up (`auth_time`) on each sensitive route; suspended/revoked/epoch-bumped sessions rejected; dashboards per role.
- **Pool/gateway tests (staging):** issuer/client/audience/token-type/scope/expiry negative tests; WAF rate limit tests; pre-sign-up rules.
- **Media:** `MalwareScanAdapter` simulated events (clean, threat, unsupported, failed, access-denied, missing/timeout, version mismatch, tag spoof, replayed event); signature/codec validation fixtures (valid mp4/mov/mkv, wrong extension, polyglot, truncated, audio-bearing); hash tests; upload replay/overwrite; large multipart; in staging, a real GuardDuty drill with the EICAR test string before enabling real uploads.
- **IAM/static:** template parser asserts agency roles have no participant tables/PII key; boundary policy denies; `check-iam-novalue-resources.py`; `check-iam-managed-policy-sizes.py --headroom 512`; `sam validate --lint` per nested template; `infra-template-size-check.sh`.
- **SMS:** simulator delivery/failure/expiry/STOP/HELP/opt-in; fail-closed when sender or opt-out lookup unavailable; no fallback to shared pool; duplicate/rate limit tests; proof Pre-Arrival SMS code paths unchanged.
- **Portal:** cookie attributes, CSP headers, no `apps/web` imports, bundle contains no CAD/agency routes, PWA/Lighthouse, a11y, mobile viewport, request-page states.
- **Integration (existing `*.handler.integration.test.ts` style) and E2E:** incident → eligibility → request → match → notify (simulator) → participant accept → upload → simulated scan → validate → dispatcher review → responder grant → playback → revoke → denied; kill-switch drill terminates active sessions within targets.
- **Regression:** `npm run test` unchanged green; flags default off.

---

## 20. Manufacturer approval dependencies
Unchanged from v1: Phase 1 has no external blockers except the SMS sender for **real** sends; Tesla developer approval, written emergency-use authorization, supported location/telemetry/recorded/live interfaces and native notifications gate Phases 2–3 and are recorded as approval records, not flags. Founder-led: Tesla registration and authorization, messaging registration.

---

## 21. Implementation backlog (sizes S ≤2d, M ≤5d, L ≤10d)

**Phase 0 follow-ups:** P0-F1 (S) entitlement/add-on mechanism and `config.vehicleConnect`; P0-F2 (S) realtime push vs polling; P0-F3 (S) DNS zone ownership and CloudFront/WAF reuse; P0-F4 (M) written privacy/security assessment + legal checklist; P0-F5 (S) GuardDuty/Cognito/IAM verification list (§17.3); P0-F6 (S) resolve ADR-VC-007 items.

**Phase 1 workstreams**
1. Foundations (L): shared package, gate resolver, strict flags, permissions/role matrix, audit event names, tests.
2. Data + IAM stack (L): tables, KMS, boundary policy, roles, static IAM tests (`Include…="false"`).
3. Participant identity (L): pool, client, triggers, authorizer, step-up, epoch, suspension/deletion.
4. Participant API + Bridge (L).
5. Adapters + registry + approval records (M).
6. Eligibility + matching + caps (M).
7. Request engine + notifier + `sendVehicleConnectSms` + simulator + dev inbox (L).
8. Media ingestion (L): buckets, GuardDuty plan (staging), scan handler, validator container, promote, chain of custody, sweepers, simulated scan adapter.
9. Agency API + dispatcher UI (L).
10. Responder grants + UI (M).
11. Portal app (L).
12. Admin: flags, kill switches (+ drills), registry, limits, metrics (M).
13. Retention/legal-hold/purge job (M) — **gate**.
14. Simulation (M): fleet, faults, labeled UI, stage guard.
15. QA/E2E/security (M).
16. Docs/runbooks (S): Tesla prerequisites, rollback, agency onboarding, incident response.

### Go-live gates (nothing below happens without them)
| Gate | Required before |
|---|---|
| G-STAGE | Any deployment: explicit approval; staging only; internal-drive deploy |
| G-DNS | Any DNS/ACM record: explicit approval + zone ownership verified |
| G-MEDIA | Real participant uploads: GuardDuty deployed, EICAR drill passed, validation controls, retention/legal-hold job (C14) |
| G-SMS | Real SMS: founder-registered sender/campaign configured, STOP/HELP verified, fail-closed tests |
| G-LEGAL | Any agency pilot: threat assessment, terms/privacy, MOU, audio/bystander policy |
| G-TESLA | Any Tesla emergency workflow: founder-confirmed written authorization + verified interfaces + dual-control approval record |
| G-PROD | Production stages: flag-check script, authorization reference, kill-switch drill |

---

## 22. Open decisions and conflicts
*(Historical — all items below are now decided in ADR-VC-007.)* All six requested decisions are applied. **New items needing your decision** (full detail in [ADR-VC-007](./adr/ADR-VC-007-proposed-additional-policy-exceptions.md)):
1. **C1** Hostname/stage: `connect-dev` vs `connect-staging` (repo `dev` = live production).
2. **C2** Dedicated, more-specific agency route/Lambda instead of changing `VisionHttpFunction`.
3. **C3** Own IAM roles instead of managed-policy shards.
4. **C4** Platform audit table because `AuditRepository` is agency-scoped.
5. **C11** Entitlement mechanism (after P0-F1).
6. **C16** One or two SMS registrations (notifications vs phone verification).
7. **C17** Cabin-audio policy (legal).
8. Evidence bucket Object Lock (Governance) — adopt or not.
Informational: C5–C10, C12–C15 (documentation updates, gates, awareness).

---

## 23. Deployment and rollback
**Path:** staging only (`source scripts/env-api-staging.sh && bash scripts/deploy.sh staging`; portal via `scripts/deploy-vehicle-connect.sh staging`). `deploy.sh` blocks `/Volumes/*` for staging/prod, so deployment runs from an internal-drive clone with `SAM_BUILD_DIR` on the internal drive. Never stage `dev` (live) without approval; no DNS/ACM/production resources without approval (G-DNS, G-STAGE).
**Order:** data+IAM stack → participant pool → app stack (`Include…=true` in staging; all flags false) → media pipeline (simulated scan adapter first) → portal → simulation on staging → enable features one gate at a time.
**Rollback (fast → slow):** (1) global/manufacturer/agency **kill switch** — seconds, terminates sessions; (2) flags to false; (3) portal: previous ECS task definition or disable CloudFront distribution — independent of the API; (4) `IncludeVehicleConnectNestedStack="false"` removes functions/routes, retaining tables, buckets, keys and user pool (`DeletionPolicy: Retain`; re-creation needs the `Existing*` parameter pattern); (5) GuardDuty protection plan disabled only with uploads already blocked.
**Protection of existing functionality:** new stacks only; no edits to existing pool, tables, SMS number/campaign, CAD, media buckets, or `VisionHttpFunction` (subject to C2); flags default off; no Lambda env changes on existing functions; full existing test suite green before merge.

## 24. Phase 1 acceptance traceability
Register without native app → portal + pool (E2E-1). Manual enrollment (E2E-1). Simulated incident → authorized request (E2E-2). Eligible participants identified (match tests). Secure test notification via simulator/dev inbox (E2E-2). Accept/decline (E2E-3). Upload authorized footage → simulated scan → available (E2E-3/MEDIA-*). Dispatcher review only when `AVAILABLE` (E2E-4). Responder share (E2E-5). Unauthorized access denied (AUTHZ-*, MEDIA-tag tests). Expired request unusable (E2E-6). Revocation ends future access (E2E-7). All actions audited (audit matrix test). Unsupported capabilities disabled (registry/gate tests). Existing functionality unaffected (regression suite, static IAM tests).

## 25. Phase 1 delta (v3)

### 25.1 Naming and environments
Product name: **NexCort Vehicle Connect**, a module of **iQ Vision**. Hosts: `connect.nexcortiq.us` (production), `connect-staging.nexcortiq.us` (staging); `connect-dev.nexcortiq.us` is forbidden; `DeploymentStage=dev` is live production. Staging has independent config, participant pool, tables, buckets and secrets, simulated incidents/vehicles, mock notifications and synthetic media; **production data is never copied to staging**. The Phase 1 template accepts `DeploymentStage=staging` only.

### 25.2 Cost correction and classification
GuardDuty Malware Protection for S3 is **$0.09/GB scanned + $0.215 per 1,000 objects**, not ~$0.60/GB. For the pilot assumption (≈80 GB, ≈270 objects/month): 80 × 0.09 + 0.27 × 0.215 ≈ **$7.26/month** (was ≈$48). Verify against the current AWS price list before approval. The Phase 1 template uses SSE-S3 rather than five KMS keys (≈$5/month saved; KMS can be added later per bucket without changing the application). Phase 1 has **no persistent telemetry infrastructure** and the plan avoids always-on compute: the participant portal is a static PWA (S3 + CloudFront) rather than ECS + ALB unless a server-rendered requirement is approved.

| Category | Items | Production pilot (est.) | Staging (est.) |
|---|---|---|---|
| **Fixed** (accrue while idle) | WAF ACL/rules on the CloudFront distribution, Secrets Manager secrets, CloudWatch alarms, Route 53 zone (existing) | ≈ $18–28 | ≈ $8–12 |
| **Usage** | API Gateway, Lambda, DynamoDB on-demand, EventBridge, CloudFront requests, S3 requests | ≈ $20–25 | ≈ $1–3 |
| **Per-participant** | Cognito (free tier ≤10k MAU), verification email (SES ≈ $0.10/1,000), push | ≈ $1–3 | $0 |
| **Per-agency** | Evidence storage (240 GB ≈ $5.5), entitlement/limits, alarms | ≈ $6 | ≈ $0.1 |
| **Video processing** | GuardDuty scan (≈ $7.26), validation compute (hash + ffprobe, ≈ $4), versions/Object Lock overhead | ≈ $11–14 | ≈ $0.5 |
| **Messaging** | Provider-dependent. PWA push/email ≈ $0. SMS: toll-free ≈ $50 for ≈4,500 messages at ≈$0.011 all-in; **short-code leasing is a large fixed monthly cost (verify)**; none of this is enabled | $0 today; ≈ $50+ if SMS is approved | $0 (mock) |
| **Future manufacturer API** | Tesla fees unknown; Phase 2 telemetry (ECS + NLB ≈ $55–90) | $0 in Phase 1 | $0 |
| **Total (static portal, PWA/email only)** | | **≈ $60–90** | **≈ $10–16** |
| **Total (static portal + SMS on toll-free)** | | **≈ $110–140** | ≈ $10–16 |
| *Prior estimate (ECS + ALB + KMS + 10DLC)* | | *≈ $190–260* | *≈ $45–70* |

These are order-of-magnitude estimates from public price points, not quotes. If the portal becomes ECS/ALB, add ≈ $56 production and ≈ $38 staging.

### 25.3 Backlog status after Phase 1
| Workstream (§21) | Status |
|---|---|
| 1 Foundations (shared domain, gate resolver, strict flags, audit names) | **Done** (`packages/shared/src/vehicle-connect/platform`). `packages/security` permission/role-matrix additions **not done** (agency handler takes an injected `canUseVision`). |
| 2 Data + IAM stack | **Defined, not deployed** (`infra/nested/stack-app-sam-vehicle-connect.yaml`); not wired into `template.yaml`; changeset awaiting approval. |
| 3 Participant identity | Architecture + dedicated pool/client/authorizer **defined**; participant token verification **done**; pre-token triggers, step-up, suspension/deletion **not done**. |
| 4 Participant API + Bridge | Consent and media-declaration routes **done**; registration, enrollment, request accept/decline, Bridge **not done**. |
| 5 Adapters + registry + approvals | **Done** (framework, enforcement wrapper, mock adapter, disabled Tesla adapter, registry, dual-control approval schema). |
| 6 Eligibility + matching + caps | Simulated matching + entitlement limits **done**; production matching against DynamoDB **not done**. |
| 7 Request engine + notifier | Notifier, STOP/HELP/START, mock provider **done**; real provider **not implemented (by design)**; dev inbox UI **not done**. |
| 8 Media ingestion | Post-scan validator, state machine, promotion **done** against ports; GuardDuty plan **defined**; EventBridge consumer, sandboxed inspector (ffprobe container), presigned multipart issuer **not done**. |
| 9 Agency API + dispatcher UI | Agency API (status, simulated matches/requests) **done**; dispatcher UI **not done**. |
| 10 Responder grants | **Not done** (gate and flag exist). |
| 11 Portal | Owned by a parallel workstream; **not in this branch**. |
| 12 Admin config | Flags/registry/entitlement logic **done**; admin endpoints/UI **not done**. |
| 13 Retention/purge | **Done** against ports. Still required before real uploads: DynamoDB/S3 adapters, scheduled run, staging drill. |
| 14 Simulation | Deterministic matching **done**; fleet/fault UI **not done**. |
| 15 QA | Unit tests only; E2E/browser **not done**. |
| 16 Docs | ADR-VC-007/008, this section. |

### 25.4 Go-live gates (all seven unchanged)
G-STAGE, G-DNS, G-MEDIA, G-SMS, G-LEGAL, G-TESLA, G-PROD. Additions to G-MEDIA: purge service wired to DynamoDB/S3 and exercised in staging, Object Lock validation in a throwaway staging bucket, EICAR drill. Additions to G-SMS: written provider acceptance of the use case ([ADR-VC-008](./adr/ADR-VC-008-participant-messaging-registration-options.md)).

---
*Prepared for review. No production resources, DNS records, secrets, SMS sends or manufacturer integrations have been created or activated.*
