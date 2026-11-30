# NexCort iQ Vehicle Connect — Phase 0: Assessment, Architecture and Implementation Plan

**Status:** DRAFT for review. No code, infrastructure, secrets, or deployments have been created or changed. Account `158961537080` (nexcortiq-prod) only; nothing here touches `621957412915`.
**Scope of this document:** Directive §29 deliverables 1–20.
**Tagline:** Connected Vehicles. Safer Communities.

---

## 0. How to read this document (and what I did not verify)

**Verified by reading source** (paths cited throughout): live video, caller media intake, pre-arrival SMS, Rapid Vision consent/authz, Live Assist manufacturer-adapter pattern, Nest citizen enrollment, Cognito pool definition, ALS/AVL location code, entitlements, audit schema, responder authz, feature-flag mechanics, SAM stack layout.

**Not verified / not done**
- I did not run the build, tests, or any AWS CLI command. Nothing was deployed.
- Repo-wide search is slow on this external volume, so greps were limited to `apps/api/src`, `packages`, `infra/nested`, `apps/web/app`, `apps/web/lib`. A full-repo search for "vehicle connect" (excluding JSON/zip) found **no existing implementation**.
- I did **not** read: the add-on/monetization catalog internals (`apps/web/lib/addons.ts`, `monetizationAddOnRepository`), the WebSocket realtime stack, `stack-app-sam-features.yaml`, or the agency `config` storage shape. These are Phase 0 follow-ups (§19, items P0-F1…F3).
- **Tesla capability claims are not verified.** Everything about Tesla (Fleet API, Fleet Telemetry, virtual keys, public-key hosting, pricing, emergency-use restrictions) reflects the directive and my general knowledge of Tesla's published developer docs. Each item must be re-verified against current Tesla documentation and the founder's written authorization before anything is built against it. Nothing in Phases 1 depends on it.
- **AWS prices in §17 are order-of-magnitude estimates** from memory of public pricing, not pulled from the pricing API. Re-run in the AWS Pricing Calculator before committing to a budget.

---

## 1. Current-state repository assessment

NexCort iQ already contains most of the building blocks Vehicle Connect needs. The **missing** pieces are: a public (non-agency) identity pool, a versioned consent ledger, multipart/large-file upload, malware scanning, a participant-side geospatial index, and a participant-facing PWA.

| Area | Finding | Evidence |
|---|---|---|
| Existing "Vehicle Connect" code | None | repo search |
| Naming collisions | `apps/api/src/connect/*` = ONVIF/RTSP camera-source access (not this product). `packages/shared/src/emergency-connect`. Marketing site already serves `/connect/nest` (citizen Nest enrollment). **All new code must use `vehicle-connect` naming** and must not be placed under `/connect`. | `apps/api/src/connect/connect-types.ts`, `nest-oauth.ts` |
| Closest precedent #1 — manufacturer adapters | **Live Assist** (`BodyCameraProvider`) is already manufacturer-agnostic with capability manifests, `PENDING_VENDOR_AUTHORIZATION` providers, a never-throw `BodyCameraResult<T>` unsupported wrapper, and a `SyntheticBodyCameraProvider`. Vehicle Connect adapters should copy this pattern exactly. | `apps/api/src/live-assist/providers/*`, `packages/shared/src/live-assist/types.ts` |
| Closest precedent #2 — public participant + proximity + consent | **Nest citizen enrollment**: homeowner OAuth tokens + lat/lng in `rapid-cortex-nest-citizen-accounts`, incident-scoped HMAC consent tokens, proximity via GSI + bounding box + haversine, never Scan. Weakness: accounts are agency-linked and the table stores precise lat/lng long-term. | `integrations/cameras/nest-tables.ts`, `nest-camera-service.ts` |
| Public caller media upload | Token-hash-keyed record, versioned consent field, presigned PUT, SMS link, TTL, retention fields, legal hold. **Single PUT only; `byteSize` capped at 200 MB; no multipart; no malware scan.** | `packages/shared/src/media/incident-media.ts`, `handlers/media/*`, `repositories/incidentMediaRepository.ts` |
| Live video | KVS WebRTC + signaling channel; caller = MASTER, dispatcher = VIEWER; heartbeat; expiry; optional KVS storage/export. `LiveVideoSession` is tied to `callerPhone`/`callerTokenHash` so it should be **referenced, not overloaded**. | `packages/shared/src/media/live-session*.ts`, `services/kinesisWebRtcService.ts`, `apps/web/components/live-video/*` |
| Rapid Vision | Vision consent (public token approve/decline → `activateSession`), session store (`INCIDENT#/SESSION#`), viewer-token route, audit types `VISION_CONSENT_*`, `VISION_ACCESS_REVOKED`. Consent here is per-session only: no versioned ledger. | `handlers/rapid-vision/consent.ts`, `rapid-vision/store.ts`, `packages/security/src/audit-schema.ts` |
| Vision RBAC | `canViewVision` / `canRequestVisionAccess` / `canVerifyVisionObservation` / `canAdminVision`. Request roles include dispatcher, supervisor, agencyadmin, agencyit and vertical roles. | `packages/shared/src/rapid-vision/authz.ts` |
| Auth / identity | Single Cognito pool `AllowAdminCreateUserOnly: true`, MFA ON (non-test), advanced security ENFORCED, Retain policies, shared as the CAD trust source. **It cannot host public self-signup** without changing policies that RULE 7 forbids changing without authorization. | `infra/nested/stack-app-sam.yaml` ~L1599 |
| SMS | `sendIncidentMediaLinkSms` factory (AWS End User Messaging, mock/simulator support, per-agency sender or shared pool). Opt-out check `isPhoneOptedOut` is **fail-open** by design for emergency guidance. `+13198358230` and the 10DLC campaign belong to Pre-Arrival iQ (RULES 5–6). | `services/sms/*`, `lib/smsFactoryEnv.ts`, `pre-arrival/optout.ts`, `pre-arrival/sms.ts` |
| Location | ALS tracker (`BatchUpdateDevicePosition`) is for **agency responder units** (`AGENCY#.../userId`). Not suitable for civilians. AVL device-state table is similarly agency units. | `apps/api/src/location/tracker.ts` |
| Entitlements | `NexCortiQProduct` = CORE/CAD/RMS/RESPONDER only, stored on the agency record, never on the JWT. Vision add-ons appear to be gated by flags and the add-on catalog (not read). | `packages/shared/src/entitlements/products.ts` |
| Responder | Responder principal verification, assignment service, membership/session/device revocation, projection. Reusable for responder grant checks. | `apps/api/src/field/responder/*`, `apps/web/app/responder/*` |
| Incident model | CAD fields available for eligibility: `cadPriority`, `cadNatureCode`, `cadMappedIncidentTypeId`, `category` (includes `domestic_disturbance`), `cadCoordinates`, `callerLocationLat/Lng`, `cadLocationConfidence`, `cadJurisdiction`, `cadUnits`. Nature-code normalization exists. | `packages/shared/src/types.ts`, `cad-nature-mapping.ts` |
| Audit | `AuditRepository` + `AUDIT_EVENT_TYPES`; agency-scoped; no `vehicle_connect.*` types yet. | `packages/security/src/audit-schema.ts` |
| Retention / legal hold | Policy service is a stub with a TODO for purge; incident media rows carry `retentionExpiresAt`, `legalHold`, retention GSI keys. | `packages/security/src/retention-policy-service.ts`, `incident-media.ts` |
| Feature flags | API `featureEnabled(name, defaultWhenUnset = true)`; web `runtime-flags.ts` `NEXT_PUBLIC_ENABLE_*`. **Repo policy is default-ON.** | `apps/api/src/lib/env.ts`, `apps/web/lib/runtime-flags.ts` |
| Web | Next.js app with a large edge `middleware.ts` (jurisdiction routing, role dashboards, `RESERVED_PUBLIC_ROUTE_FIRST_SEGMENTS`). Public token routes exist (`/media/upload/[token]`, `/media/live/[token]`, `/pa/[token]`, `/c/[cardId]`). Service worker registration exists; **no web-push implementation found**. | `apps/web/middleware.ts`, `apps/web/app/*`, `components/pwa/` |
| Infra pattern for optional modules | **Loadout**: separate `stack-data-layer-loadout.yaml` + `stack-app-sam-loadout.yaml`, parent `IncludeLoadoutAppNestedStack` default `"false"`. Live Assist: own tables and own IAM role in own stack. | `infra/nested/template.yaml` ~L948, L1143, L4121 |
| Template size | `infra/nested/template.yaml` is already ~245 KB, over the 200 KB proxy limit in `.cursorrules`. Pre-existing; adding one nested-stack reference is small, but run the size check before and after. | `ls -la infra/nested` |
| Malware scanning | **None found** in `apps/api/src`, `infra/nested`, `packages`. | grep |

---

## 2. Reusable service inventory

| Directive item | Reuse? | What / where | Gap to close |
|---|---|---|---|
| Authentication / Cognito | **No (new pool)** | Reuse Cognito *code patterns*, pre-auth/post-confirm Lambda style | New **Participant User Pool** (§7) |
| API Gateway / Lambda | Yes | Agency side: router inside `VisionHttpFunction`. Participant side: new public function in new nested stack with its own authorizer | Second JWT authorizer |
| DynamoDB access patterns | Yes | `ddb` from `baseRepository`, token-hash lookup, TTL, retention keys | New tables (§8) |
| SMS | Yes | `sendIncidentMediaLinkSms` factory, mock/simulator | New `messageType`, **fail-closed** opt-out check, dedicated sender/campaign |
| Caller media intake | Partly | Token hash model, presigned PUT, consent fields | Multipart, >200 MB, malware scan, hashes, quarantine |
| Live streaming | Yes (Phase 3) | `kinesisWebRtcService`, KVS bundle, heartbeat | `VehicleMediaSession` that *references* KVS channel |
| iQ Vision UI | Yes | `VisionCommandCenter`, `RapidVisionPanel`, `VisionStreamPlayer` | New "Vehicle Connect" tab |
| Responder dashboard | Yes | `field/responder/authz`, assignment service, `responder-incident-dashboard.tsx` | `ResponderMediaGrant` |
| CAD integration | Read only | Incident fields via `incidentRepository` | **No CAD write-back** (stays fail-closed) |
| Incident management | Yes | `incidentRepository`, `TenantAccessGuard.assertIncidentAccess` | none |
| Location | **Partly** | Amazon Location client/geocoding, `geofence.ts` for jurisdiction checks | Participant-side cell index (not the ALS tracker) |
| Notification | Yes | SMS factory; email via SES; field push patterns | Browser/PWA push (VAPID) is new |
| Consent | **No** | Pattern only (`incidentMediaConsentSchema`, Vision consent tokens) | Versioned, append-only ledger |
| Audit | Yes | `AuditRepository` + new `vehicle_connect.*` event types | Participant-partition audit |
| Tenant isolation | Yes (agency side) | `TenantAccessGuard`, `agencyId` keys | Participant domain is not a tenant — see §7.4 |
| Entitlements | Yes | Agency record + add-on catalog (to confirm) | `VEHICLE_CONNECT` Vision entitlement + `config.vehicleConnect` |
| Feature flags | Yes, **with an exception** | `featureEnabled`, `runtime-flags.ts` | Default-OFF variant (§12) |

---

## 3. Proposed architecture

### 3.1 Principles
1. **Two trust domains, one narrow bridge.** Participant domain (platform-scoped, civilian-owned) and Agency domain (tenant-scoped, incident/evidence). They connect only through `VehicleAssistanceRequest` / `AssistanceRequestRecipient` records that carry opaque tokens and **no participant PII**.
2. **Agency never queries the participant network.** Only a matching Lambda reads the location index. Dispatchers see counts and per-recipient anonymous status; identity/location detail appears only after the participant accepts and only to the minimum needed.
3. **Capabilities are data, not code branches.** A registry + a mandatory enforcement wrapper decide what an adapter may do.
4. **Simulation is a separate partition**, never mixed with real participants.
5. **Everything is dark by default** (flags default OFF, nested stack `Include…=false`, staging only).

### 3.2 System diagram

```mermaid
flowchart TB
  subgraph Public["Participant domain (connect.nexcortiq.us)"]
    PWA["Vehicle Connect PWA\n(Next.js, no agency code)"]
    PPool["Participant Cognito Pool\n(new, separate)"]
    PAPI["VehicleConnectPublicHttpFunction\n/api/vehicle-connect/public/*"]
    PTAB[("vc-participants\nvc-vehicle-cells")]
  end

  subgraph Bridge["Bridge (no PII)"]
    MATCH["Matching Lambda\n(only reader of cells)"]
    REQ[("vc-requests\nrequest + recipient tokens")]
    SQS["SQS: notify / scan / expire"]
  end

  subgraph Agency["Agency domain (existing stack, agency JWT)"]
    VIS["VisionHttpFunction router\n/api/vision/vehicle-connect/*"]
    DASH["iQ Vision → Vehicle Connect tab"]
    RESP["Responder Dashboard"]
    MEDIA[("S3 evidence bucket\nvc-media table")]
    AUD[("AuditRepository")]
  end

  PWA --> PPool
  PWA --> PAPI --> PTAB
  DASH --> VIS --> MATCH --> PTAB
  VIS --> REQ
  MATCH --> REQ --> SQS --> SMS["End User Messaging"] --> PWA
  PAPI --> REQ
  PWA -- "presigned multipart" --> MEDIA
  MEDIA -- "scan: CLEAN" --> VIS
  VIS -- "ResponderMediaGrant (short-lived)" --> RESP
  VIS --> AUD
  PAPI --> AUD

  subgraph Adapters["Manufacturer integration framework"]
    REG["Capability Registry"]
    ENF["Enforcement wrapper\n(flag + capability + consent)"]
    A1["ManualVehicleAdapter"]
    A2["MockVehicleAdapter"]
    A3["TeslaVehicleAdapter\n(disabled)"]
  end
  PAPI --> ENF --> REG
  ENF --> A1 & A2 & A3
```

### 3.3 Where code lives

| Concern | Location |
|---|---|
| Shared types, Zod schemas, state machines, authz, capability registry types, token helpers | `packages/shared/src/vehicle-connect/` (exported from `rapid-cortex-shared`) |
| Adapters | `apps/api/src/vehicle-connect/adapters/` (mirrors `live-assist/providers/`) |
| Agency-side handlers | `apps/api/src/handlers/vehicle-connect/` routed from `VisionHttpFunction` (complies with the "no new Vision Lambda/route" rule) |
| Participant-side handlers | `apps/api/src/handlers/vehicle-connect/public/` → `VehicleConnectPublicHttpFunction` |
| Data stack | `infra/nested/stack-data-layer-vehicle-connect.yaml` |
| App stack | `infra/nested/stack-app-sam-vehicle-connect.yaml` (own role, own authorizer; `IncludeVehicleConnectNestedStack` default `"false"`) |
| Portal | **Recommended:** new `apps/vehicle-connect-web` Next.js app (§11) |
| Dispatcher UI | `apps/web/components/rapid-vision/vehicle-connect/*` |
| Responder UI | `apps/web/components/responder/vehicle-connect/*` |
| Docs | `docs/vehicle-connect/*` |

**Why a separate public participant function/authorizer even though Vision routes normally live in `VisionHttpFunction`:** participant tokens must *never* be accepted by agency routes. A different issuer and authorizer makes that structural, not a code check. This follows the existing public-handler precedent (`/api/public/vision/consent/*`, `publicIncidentMediaHttp`).

---

## 4. Manufacturer adapter specification

### 4.1 Contract
Modeled on `BodyCameraProvider`. Differences from the directive's sketch: every method receives an `AdapterContext` (so enforcement has participant/vehicle/consent facts), and every method returns `VehicleResult<T>` so "unsupported" is data, not an exception.

```typescript
export type ManufacturerId =
  | "tesla" | "rivian" | "ford" | "gm" | "bmw" | "mercedes" | "stellantis"
  | "toyota" | "hyundai" | "kia" | "volkswagen" | "third_party_dashcam"
  | "manual" | "mock";

export interface AdapterContext {
  manufacturer: ManufacturerId;
  participantId: string;
  connectionId: string | null;
  vehicleId: string | null;
  environment: "production" | "simulation";
  requestId: string | null;       // incident-scoped operations only
  recipientId: string | null;
  now: () => Date;
}

export type VehicleUnsupportedCode =
  | "CAPABILITY_NOT_SUPPORTED"
  | "CAPABILITY_NOT_AVAILABLE"      // registry state is not "available"
  | "MANUFACTURER_APPROVAL_REQUIRED"
  | "FEATURE_DISABLED"
  | "CONSENT_REQUIRED"
  | "AUTHORIZATION_REQUIRED"
  | "VEHICLE_OFFLINE"
  | "PROVIDER_ERROR";

export type VehicleResult<T> =
  | ({ supported: true } & T)
  | { supported: false; code: VehicleUnsupportedCode; manufacturer: ManufacturerId;
      capability: string; message: string };

export interface VehicleManufacturerAdapter {
  readonly manufacturer: ManufacturerId;
  getCapabilities(ctx): Promise<VehicleResult<{ capabilities: ManufacturerCapabilities }>>;
  initiateAuthorization(ctx): Promise<VehicleResult<{ session: AuthorizationSession }>>;
  handleAuthorizationCallback(ctx, cb: AuthorizationCallback): Promise<VehicleResult<{ connection: ManufacturerConnection }>>;
  refreshAuthorization(ctx): Promise<VehicleResult<{}>>;
  revokeAuthorization(ctx): Promise<VehicleResult<{}>>;
  listVehicles(ctx): Promise<VehicleResult<{ vehicles: ConnectedVehicle[] }>>;
  getVehicleStatus(ctx): Promise<VehicleResult<{ status: VehicleStatus }>>;
  getVehicleLocation(ctx): Promise<VehicleResult<{ location: AuthorizedVehicleLocation }>>;
  subscribeToTelemetry(ctx): Promise<VehicleResult<{ subscription: TelemetrySubscription }>>;
  getAvailableCameras(ctx): Promise<VehicleResult<{ cameras: VehicleCamera[] }>>;
  listAvailableRecordings(ctx, req: RecordingRequest): Promise<VehicleResult<{ recordings: VehicleRecording[] }>>;
  requestRecordedFootage(ctx, req: MediaAccessRequest): Promise<VehicleResult<{ session: MediaSession }>>;
  requestLiveStream(ctx, req: MediaAccessRequest): Promise<VehicleResult<{ session: MediaSession }>>;
  terminateMediaSession(ctx, sessionId: string): Promise<VehicleResult<{}>>;
}
```

### 4.2 Mandatory enforcement wrapper
Adapters are **never called directly**. `createEnforcedAdapter(adapter, deps)` wraps every method and, before delegating, checks in order:

1. Global kill switch and module flag (`VEHICLE_CONNECT_ENABLED`) and the per-manufacturer flag.
2. Registry capability state for `(manufacturer, capability)`. Only `available` passes in production; `testing`/`development` pass only when `environment === "simulation"` or the agency is on an explicit pilot allow-list, and results are labeled.
3. Agency entitlement + region availability.
4. For emergency operations (`getVehicleLocation` used for matching, telemetry, media): `emergencyUseApproved` for that manufacturer.
5. Consent: an unexpired, unrevoked `VehicleConsentRecord` of the matching type, incident-scoped for media.
6. Participant/vehicle ownership (`vehicle.participantId === ctx.participantId`).

Any failed check returns `{ supported: false, code, … }` and writes an audit event. A new adapter author cannot skip these checks.

### 4.3 Adapters shipped in Phase 1

| Adapter | Behavior |
|---|---|
| `ManualVehicleAdapter` | Capabilities: account link ✗, vehicle discovery ✗, location = **participant-reported only** (`independently_reported`), recorded video = manual upload ✓, live ✗, telemetry ✗. Never claims a manufacturer-verified location. |
| `MockVehicleAdapter` | Deterministic synthetic fleet (Tesla/Rivian/Ford/Chevrolet/other labels), configurable faults (offline, stale, moving, outage, stream drop). Output always `source: "simulated"`; every payload carries `isSimulated: true`. Registered only when `VEHICLE_CONNECT_SIMULATION_ENABLED` and `environment === "simulation"`. |
| `TeslaVehicleAdapter` | **Compile-time scaffold only.** Every method returns `MANUFACTURER_APPROVAL_REQUIRED` / `FEATURE_DISABLED` unless all Tesla flags are on **and** registry says `available`. No network calls are implemented in Phase 1. No camera methods beyond `CAPABILITY_NOT_SUPPORTED`. |

### 4.4 Tesla guardrails (encoded, not just documented)
- Tesla flags (`TESLA_INTEGRATION_ENABLED`, `TESLA_EMERGENCY_USE_APPROVED`, …) default `false`; secrets referenced by Secrets Manager ARN only (`rapid-cortex/vehicle-connect/tesla`), never env values.
- A CI test asserts the Tesla adapter makes zero outbound HTTP calls when flags are off, and that no file in the repo references undocumented Tesla camera endpoints.
- `getVehicleLocation` for **matching** additionally requires `TESLA_EMERGENCY_USE_APPROVED=true`; a *non-emergency* account-linking flow can be exercised earlier only with explicit approval.
- Production flag changes are blocked by `deploy.sh` checks (same pattern as CAD write-back) — to be added in Phase 1 backlog.

### 4.5 Tesla integration prerequisites (documentation deliverable, to verify with Tesla)
OAuth client registration and redirect URI (`TESLA_REDIRECT_URI` on `connect.nexcortiq.us`); partner domain registration and a public key served from the portal domain under a `/.well-known/` path as Tesla specifies; per-region Fleet API base URL; virtual-key pairing UX where vehicles require it; Fleet Telemetry server (mTLS, long-lived connections → ECS Fargate + NLB, Phase 2 only). Details go in `docs/vehicle-connect/TESLA-INTEGRATION-PREREQUISITES.md` during Phase 1; **all values marked "verify against current Tesla docs."**

---

## 5. Manufacturer capability registry

### 5.1 Model
`ManufacturerCapabilityRegistry` item per manufacturer (platform scope, RC admin managed) with per-agency overrides (can only *narrow*).

States: `unsupported | pending_investigation | pending_manufacturer_approval | development | testing | available | temporarily_unavailable | disabled`.

Capabilities tracked (each with state + `updatedAt`, `updatedBy`, `docRef`): `accountLinking`, `vehicleDiscovery`, `gpsLocation`, `parkedStatus`, `fleetTelemetry`, `liveExteriorVideo`, `recordedVideoRetrieval`, `multipleCameraAngles`, `nativeVehicleNotifications`, `manufacturerAppNotifications`. Plus: `emergencyUseAuthorization` (state + `approvalDate` + `agreementRef`), `geographicAvailability`, `hardwareCompatibility`, `integrationApprovalDate`, `documentationRef`.

### 5.2 Rendering rule (enforced in one function)
`isCapabilityFunctional(state, environment)` → `true` only for `available`. In `simulation`, `development`/`testing` render as functional **with a visible "SIMULATED/TEST" badge**. Every other state renders an explanation, never an enabled control. UI components must call this function; a lint-style test fails if a component reads capability state directly.

### 5.3 Initial Phase 1 values

| Capability | Tesla | Manual | Mock |
|---|---|---|---|
| accountLinking | pending_manufacturer_approval | unsupported | simulation: testing |
| vehicleDiscovery | pending_manufacturer_approval | unsupported | testing |
| gpsLocation | pending_manufacturer_approval (emergency-use) | available (participant-reported, labeled) | testing |
| parkedStatus | pending_investigation | unsupported | testing |
| fleetTelemetry | pending_manufacturer_approval | unsupported | testing |
| liveExteriorVideo | pending_investigation | unsupported | testing |
| recordedVideoRetrieval | pending_investigation | **available (manual upload)** | testing |
| multipleCameraAngles | pending_investigation | available (multi-file upload with angle label) | testing |
| native/app notifications | pending_investigation | unsupported | unsupported |

---

## 6. API specifications

All routes are `/api/…`, HTTP API v2, Zod request/response from `packages/shared`, correlation headers, structured 400s. Agency routes: agency JWT authorizer + `getUserContext` + `canXxx` at the top. Participant routes: participant authorizer + principal check. **No route accepts `agencyId` from the URL as authority**; `agencyId` comes from the verified session (agency side) or from the token-resolved request record (participant side).

### 6.1 Participant routes — `/api/vehicle-connect/public/*` (participant JWT unless marked)

| Method / path | Purpose | Notes |
|---|---|---|
| `POST /participants` (no JWT; post-confirm creates) | Create participant profile | Idempotent on Cognito `sub` |
| `GET/PATCH /participants/me` | Profile, notification prefs | |
| `POST /participants/me/verify-phone/start` & `/confirm` | SMS OTP for E.164 ownership | Rate-limited; stores phone hash for dedupe |
| `GET/POST /vehicles`, `PATCH/DELETE /vehicles/{vehicleId}` | Vehicle enrollment | VIN optional + gated |
| `GET /manufacturers` | Registry view (functional vs. explanation) | Public data only |
| `POST /manufacturers/{id}/connect/start` / `GET …/callback` | Account linking | Returns `FEATURE_DISABLED` in Phase 1 |
| `GET/POST /consents`, `POST /consents/{consentId}/revoke` | Versioned consent ledger | Append-only; revoke emits event |
| `PUT /vehicles/{id}/location` | Participant-reported location (labeled `independently_reported`) | Short TTL; user-initiated only; no background tracking |
| `GET /requests` | Active/previous requests for this participant | |
| `GET /requests/by-token` (token + participant session) | Resolve secure link → request summary | See §7.3 |
| `POST /requests/{recipientId}/respond` | `accept` / `decline` / `report` | Incident- & media-type-specific consent included |
| `POST /requests/{recipientId}/uploads` | Create upload (multipart) | Returns presigned part URLs |
| `POST /requests/{recipientId}/uploads/{mediaId}/complete` | Complete multipart; SHA-256 declared | Triggers scan |
| `POST /requests/{recipientId}/revoke` | Stop sharing | Terminates future access immediately |
| `GET /sharing-history` | Per participant | |
| `POST /account/withdraw`, `DELETE /account` | Withdraw / delete | Explains retention of already-shared evidence |

### 6.2 Agency routes — `/api/vision/vehicle-connect/*` (inside `VisionHttpFunction`)

| Method / path | Role gate | Purpose |
|---|---|---|
| `GET /incidents/{incidentId}/eligibility` | `canRequestVehicleAssist` | Eligibility result + reason codes + exclusion flags |
| `POST /incidents/{incidentId}/requests` | `canRequestVehicleAssist` | Create DRAFT (type, radius, capabilities) |
| `POST /requests/{id}/preview` | same | Compute eligible count + proposed notification (no sends) |
| `POST /requests/{id}/submit` | same | → PENDING_AUTHORIZATION |
| `POST /requests/{id}/authorize` | `canAuthorizeVehicleAssist` (dispatcher+; supervisor co-sign configurable) | → AUTHORIZED → send |
| `GET /requests/{id}` / `GET /incidents/{id}/requests` | `canViewVehicleAssist` | Status, counts, recipient anonymous list |
| `POST /requests/{id}/terminate` | `canRequestVehicleAssist` | Terminate; cascades media sessions |
| `GET /requests/{id}/media` | `canReviewVehicleMedia` | List scanned-CLEAN media; presigned view URL (short-lived) |
| `POST /media/{mediaId}/approve-share` | `canShareVehicleMedia` | Creates `ResponderMediaGrant` |
| `POST /media/{mediaId}/revoke-share` | same | Revoke grant |
| `GET /config` / `PUT /config` | `canAdminVehicleConnect` (agencyadmin/agencyit) | Radius, eligible natures, exclusions, expiry, limits |

### 6.3 Responder routes — `/api/field/vehicle-connect/*` (responder principal)
`GET /incidents/{incidentId}/grants`, `GET /grants/{grantId}/playback` (short-lived URL; assignment re-verified on each call; playback audited).

### 6.4 Platform admin — `/api/rc-admin/vehicle-connect/*` (`rcsuperadmin`, `rcadmin`)
Registry management, manufacturer flags, agency entitlements, regional availability, global request/notification limits, integration suspension, **emergency kill switch**, retention config, metrics.

### 6.5 Cross-cutting
- Per-IP and per-participant rate limits (WAF + application counters in DynamoDB with TTL following `externalApiRateLimitRepository`).
- Idempotency key header on all POSTs that create requests, recipients, uploads.
- Responses never contain other participants' identifiers.

---

## 7. Authentication and authorization design

### 7.1 Participant identity — new Cognito pool (needs your approval)
Why: the existing pool is admin-create-only with enforced MFA and is the CAD trust source. Public self-signup requires different policy, and RULE 7 forbids changing the existing pool without explicit authorization.

Design: `rapid-cortex-vc-participants-{stage}` pool, self-signup on, email + phone verification, optional TOTP, `custom:principal=participant`, **no `custom:role`, no `custom:agencyId`**, own app client(s), own pre-token Lambda that strips any agency claims, advanced-security features evaluated for cost (§17). Group `VC_PARTICIPANT` only. `DeletionPolicy: Retain`.

Alternative with less infra: passwordless SMS-OTP custom auth in the same new pool. Recommend starting with email+password+verified phone; revisit.

### 7.2 Separation guarantees
1. Different issuer + different HTTP API authorizer → a participant token fails on every agency route; agency tokens fail on participant routes.
2. `normalizeSessionRole()` must **not** map `custom:principal=participant` to any PSAP role; add a test that participant claims never resolve to a role in `rapid-cortex-roles.ts` (and that `commsupervisor` etc. are not accidentally produced).
3. Participant principals are not `UserContext` and are not accepted by `AuthorizationService`.
4. Participant success never creates agency membership, invites, or Cognito group membership in the agency pool.

### 7.3 Secure request link
- URL: `https://connect.nexcortiq.us/r/{token}`; token = 256-bit random, only SHA-256 stored (same approach as `incidentMedia.tokenHash`), single recipient, single request.
- Link alone is **not enough**: the viewer must hold a participant session for the enrolled participant, or complete an SMS OTP to the enrolled number (step-up). A forwarded link cannot be used by someone else.
- Short TTL (default request expiry 30 min, agency-configurable, hard max 24 h). Expired/terminated/revoked requests return 410 and cannot be reused (acceptance criterion).
- Replay: accept/decline are state transitions guarded by conditional writes; second submission is a no-op returning current state.
- Abuse: "Report suspicious request" creates an abuse record and may auto-suspend that agency's ability to send (admin review).

### 7.4 Tenancy — explicit exception to "agencyId on every DynamoDB access"
Participant-domain rows are **not agency-owned**. Compensating controls:
- Participant tables are keyed `PARTICIPANT#{id}` and readable only by (a) the participant authorizer scoped to `sub` → participantId, and (b) the matching/notification service roles via IAM-restricted Lambdas.
- Agency-domain tables always carry `AGENCY#{agencyId}` in the key; every query is a key condition.
- The token-hash resolver is the only cross-domain read and returns `{agencyId, requestId, recipientId}` without PII.
- Agency IAM roles have **no** permission on participant tables; participant roles have no permission on agency evidence tables except the narrowly scoped presigned-upload prefix.
- `rcsuperadmin` keeps cross-tenant access; `rcitadmin` is **not** admitted on request/media rows (matches `TenantAccessGuard` semantics).

I recommend you explicitly accept this exception, because it deviates from the literal wording of the global rule.

### 7.5 Agency RBAC (new helpers modeled on `rapid-vision/authz.ts`)

| Helper | Allowed |
|---|---|
| `canViewVehicleAssist` | dispatcher, supervisor, agencyadmin, agencyit, analyst, auditor (read-only), command, vertical view roles |
| `canRequestVehicleAssist` | dispatcher, supervisor, agencyadmin, command, vertical supervisory roles (**not** analyst/auditor/agencyit-by-default) |
| `canAuthorizeVehicleAssist` | dispatcher/supervisor per agency config (`singleAuthorizer` vs `dispatcherPlusSupervisor`); mandatory supervisor for exception incidents |
| `canReviewVehicleMedia` | dispatcher, supervisor, agencyadmin (incident-assigned) |
| `canShareVehicleMedia` | dispatcher, supervisor |
| `canAdminVehicleConnect` | agencyadmin (agencyit view) |
| Platform admin | rcsuperadmin, rcadmin (kill switch, registry); rcitadmin none |

Required tests per `.cursorrules`: wrong role → 403; cross-agency → 403/404; participant JWT on agency route → 401/403; product-vertical roles that shouldn't reach PSAP routes remain denied. Dashboard isolation: Vehicle Connect tab appears only for roles that have `canViewVehicleAssist` **and** the Vision entitlement **and** the flag.

### 7.6 Responder access
Reuse `verifyResponderPrincipal` and assignment checks. Grant is per `(mediaId, incidentId, responderUserId|unit)`, max TTL minutes (default 15), re-verified on each playback fetch, revocable, audited. Responders never get participant identity, account IDs, or manufacturer tokens.

---

## 8. Data model specifications

DynamoDB, `rapid-cortex-vc-{table}-{stage}`, `DeletionPolicy: Retain`, PITR on, SSE with a dedicated KMS key. New tables go in `stack-data-layer-vehicle-connect.yaml`. IAM: tables are used only by Vehicle Connect Lambdas → **own role in own stack** (same as Live Assist), which avoids bloating shared managed-policy shards A/B/C. I will still run `check-iam-managed-policy-sizes.py --headroom 512` and `check-iam-novalue-resources.py` to prove nothing regressed. All environment values are `SIM#`-prefixed in simulation.

### 8.1 Participant domain (platform-scoped)

**`vc-participants`** — `pk=PARTICIPANT#{id}`
| sk | Entity |
|---|---|
| `PROFILE` | VehicleConnectParticipant (cognitoSub, emailHash, phoneHash, phoneVerifiedAt, status, createdAt) |
| `VEHICLE#{vehicleId}` | RegisteredVehicle (manufacturer, model, year, nickname, color?, vinEncrypted?, enrollmentStatus, locationPermission, mediaCapabilities, integrationHealth, lastConnectedAt, consentVersion) |
| `CONN#{manufacturer}` | ManufacturerConnection (status, secretArn → tokens live in Secrets Manager/KMS-wrapped, not here) |
| `CONSENT#{type}#{iso}` | VehicleConsentRecord (immutable; `grant|revoke`, version, scope, expiresAt, ip hash, UA hash) |
| `NOTIFPREF` | notification preferences |
| `AUDIT#{iso}#{id}` | participant-side audit (append-only, conditional put) |

GSIs: `ByCognitoSub`, `ByPhoneHash` (dedupe/abuse), `ByStatus` (admin metrics, sparse).

**`vc-vehicle-cells`** — location index (not the ALS tracker)
`pk=CELL#{geohash5}`, `sk=VEH#{vehicleId}`; attrs: `participantId`, `locationSource` (`manufacturer_verified|independently_reported|participant_device|simulated`), `lat/lng` (rounded), `accuracyM`, `observedAt`, `parked?`, `manufacturer`, `eligibleFlags`. **TTL 2 hours** (agency can lower). No history retained. Precision 5 (~4.9 km cell) with 3×3 neighbors then haversine post-filter covers up to the 1-mile option; hot cells are bounded by participant count.

Rules: `participant_device` source is stored only as a distinct class and **never treated as vehicle location** (directive: do not infer vehicle location from phone). Default matching excludes it.

### 8.2 Agency domain (tenant-scoped)

**`vc-requests`** — `pk=AGENCY#{agencyId}#REQ#{requestId}`
| sk | Entity |
|---|---|
| `META` | VehicleAssistanceRequest (incidentId, type, status, radiusMeters, createdBy, authorizedBy[], expiresAt, counters, idempotencyKey, ttl for expired drafts) |
| `EVT#{iso}#{n}` | State-transition event (from, to, actor, reason) |
| `RCPT#{recipientId}` | AssistanceRequestRecipient (opaque `recipientId`, `participantRef` = encrypted pointer, state, tokenHash, deliveredAt, viewedAt, respondedAt, consentRef, notification refs, ttl) |
| `MEDIA#{mediaId}` | pointer to media record |
| `GRANT#{grantId}` | ResponderMediaGrant |

GSIs: `ByIncident` (`AGENCY#a#INC#i` / created), `ByTokenHash` (hash → agency/request/recipient; sparse), `ByStatusExpiry` (expiry sweeper; sparse).

**`vc-media`** — `pk=AGENCY#{agencyId}#REQ#{requestId}`, `sk=MEDIA#{mediaId}`
VehicleRecording / VehicleMediaSession: `sourceClass` (`live|delayed_live|recently_recorded|historical|simulated`), `originType` (`vehicle_camera|smartphone|simulated`), `cameraAngle`, `capturedAt` + `timestampProvenance` (`source_supplied|owner_entered|independently_verified`), `locationProvenance`, `originalS3Key`, `derivativeS3Keys[]`, `sha256`, `byteSize`, `scanStatus` (`PENDING|CLEAN|INFECTED|ERROR`), `retentionExpiresAt`, `legalHold…`, `mediaSessionState`.

**`vc-config`** — platform registry (`pk=MFR#{id}`), agency config (`pk=AGENCY#{id}`, `sk=VC_CONFIG`), abuse reports, kill-switch state.

Audit for agency-side events uses the existing `AuditRepository` with new `AUDIT_EVENT_TYPES`: `vehicle_connect.request.{created,submitted,authorized,sent,terminated,expired}`, `…recipient.{delivered,viewed,accepted,declined,revoked,failed}`, `…media.{upload_started,uploaded,scan_clean,scan_infected,viewed,shared,share_revoked,played}`, `…consent.{granted,revoked}`, `…admin.{config_changed,kill_switch,registry_changed}`, `…abuse.reported`.

### 8.3 Conventions
Conditional writes for every transition (`#status = :from`), idempotency keys, TTL on temporary rows (expired recipients, OTP, tokens), evidentiary rows use retention keys like `incident-media.ts`, no Scan, no cross-tenant query.

### 8.4 Evidence S3
`rapid-cortex-vc-evidence-{stage}-{accountId}`; prefix `vehicle-connect/{agencyId}/{requestId}/{mediaId}/original` and `/derived/`; SSE-KMS; versioning on; Block Public Access; no ACLs; presigned URLs only; a **quarantine prefix** that Lambda roles cannot read until `scanStatus=CLEAN`.

---

## 9. Consent management design

**Types:** `enrollment`, `manufacturer_authorization`, `vehicle_location`, `sms_notifications`, `browser_notifications`, `recorded_footage_share` (incident-specific), `live_camera_share` (incident-specific), `responder_distribution` (incident-specific).

**Rules**
- Ledger is append-only; current state = latest record per `(participantId, type, scope)`.
- Each record: `consentVersion`, text hash, `grantedAt`, `expiresAt?`, `scope` (`vehicleId` or `requestId`+`mediaType`), method, IP/UA hashes.
- **Enrollment ≠ camera access.** Media consent is created only on the request page, per incident and per media type; recorded-only never implies live.
- **Revocation** writes a `revoke` record, immediately: terminates active media sessions, invalidates presigned upload URLs/ResponderMediaGrants for *future* access, and blocks new playback. Already-collected evidence follows agency retention/legal hold; the consent UI states this plainly.
- SMS consent is separate, double opt-in (reply or link confirmation), STOP honored platform-wide via End User Messaging opt-out list; **Vehicle Connect checks opt-out fail-closed** (the opposite of Pre-Arrival's fail-open), because these messages are voluntary solicitations.
- Consent-version bump forces re-consent before the next request is shown.

---

## 10. Geospatial matching design

**Trigger:** only after a dispatcher `preview` or `submit`. Never automatic from CAD priority or `incident.created`.

**Inputs:** incident coordinates (`cadCoordinates` → `callerLocationLat/Lng`), `cadLocationConfidence`, agency config radius (options: 250 ft, 500 ft, 1,000 ft, 0.25/0.5/1 mi, agency-defined within platform max), jurisdiction (`cadJurisdiction` + `geofence.ts` polygon check).

**Algorithm:** geohash5 3×3 cell queries → haversine filter → eligibility predicates → rank → cap by agency max recipients → return `{eligibleCount, cappedCount, reasonHistogram}` to the dispatcher. Recipient list is created server-side; dispatcher sees anonymous recipient IDs and state, **not** participants, until accept.

**Eligibility predicates (all must pass):** enrollment active; current consents (`enrollment`, `vehicle_location`, notifications on a channel); location source allowed by agency config; freshness (≤ `maxLocationAgeMinutes`, default 15 for emergency use; agencies may tighten); accuracy ≤ threshold; vehicle supports requested media type per **registry state and participant capability**; parked required when known (unknown → ineligible unless agency allows); inside agency jurisdiction/region availability; manufacturer approval for that location source; notification preference matches; frequency cap (per participant per 24 h and per agency per hour); not previously declined this incident; not in an abuse cooldown.

**Location class labels** (displayed everywhere and stored): `manufacturer_verified`, `independently_reported`, `participant_device`, `simulated`. Only the first two are matchable; the third requires explicit agency config *and* participant consent and is labeled "phone location."

**Phase 1:** `independently_reported` (participant taps "I'm parked here" — user-initiated, timestamped) and `simulated`. No continuous tracking. No background location collection from the web portal.

**Privacy:** index retains only the latest point with TTL; matching reads are audited (agency, incident, radius, count — not identities).

---

## 11. Public web portal design (`connect.nexcortiq.us`)

**Recommendation:** separate Next.js app `apps/vehicle-connect-web` in the monorepo.
- **For:** the main `apps/web` middleware is large and role-aware; public civilians should not receive agency bundles, share cookies, or traverse jurisdiction routing. Cleaner CSP/CORS and independent kill-switch.
- **Against:** one more deployable (~+$18–40/mo on Fargate, or static+API if fully client-rendered).
- **Alternative:** host routing inside `apps/web` (`connect.nexcortiq.us` → route group). Cheaper, but couples fate and widens blast radius.
Decision requested (see end).

**Pages (directive §4):** landing; create account; sign in; verify email; verify mobile; register vehicle; connect manufacturer account (shows registry-driven availability); my vehicles; notification preferences; privacy & consent; active requests; sharing history; account settings; withdraw; delete account; plus `/r/{token}` assistance request page and `/.well-known/` (Tesla key later).

**PWA:** manifest + service worker (app-shell caching only, **never cache request pages or media**); installable but not required. Browser notifications optional; **web-push needs VAPID + subscription storage and (on iOS) a home-screen-installed PWA**, so SMS remains the primary channel. Gated by `VEHICLE_CONNECT_PWA_ENABLED`.

**Assistance request page (mobile-first):** agency identity (verified display name), expiry countdown, safety text ("respond only when safely parked; do not approach"), per-capability options rendered via the registry rule, explicit per-incident consent, separate buttons: Share Saved Footage / Share Live Cameras / Share Both / Decline, "Stop sharing", "Report suspicious request", "What happens to shared video?" retention explanation. No incident details beyond a generic category.

**Frontend standards:** server components by default, Tailwind dark theme, `NEXT_PUBLIC_ENABLE_*` gates, no logos with `w-full h-auto`, verify PNG dimensions, tests with Vitest.

---

## 12. Feature flags

**Policy conflict to resolve:** repo policy says new operational flags default ON when unset, except pilot-gated or legal/ops-risk flags. Vehicle Connect fits the exception (legal exposure, civilian privacy, manufacturer terms, your directive). Therefore:
- Add `featureEnabledDefaultOff(name)` (explicit) in `apps/api/src/lib/env.ts` and `envFlagDefaultOff` in `runtime-flags.ts`.
- The "default-on" test required for new flags is replaced by a **default-off test** for each flag below, plus a test that the simulation flag defaults ON only in `simulation` environment.
- `.env.example` and `scripts/env-api-*.sh` get the flags with explicit values.

Flags (names per directive; web mirrors via `NEXT_PUBLIC_ENABLE_VEHICLE_CONNECT_*` for UI visibility only; **server is the authority**):
`VEHICLE_CONNECT_ENABLED`, `…_PUBLIC_PORTAL_ENABLED`, `…_SIMULATION_ENABLED` (default **true** only outside production), `…_SMS_ENABLED`, `…_PWA_ENABLED`, `…_MANUAL_UPLOAD_ENABLED`, `…_LIVE_VIDEO_ENABLED`, `…_RECORDED_VIDEO_ENABLED`, `…_RESPONDER_SHARING_ENABLED`, `…_MANUFACTURER_LOCATION_ENABLED`, `…_NATIVE_NOTIFICATIONS_ENABLED`, plus the Tesla flags in §7 of the directive. Emergency kill switch is a DynamoDB-backed runtime switch (fast, no deploy) layered above env flags.

---

## 13. State machines

Defined once in `packages/shared/src/vehicle-connect/state-machines.ts` as transition tables; every write uses conditional `#status = :from`; every transition appends an `EVT#` row with actor and timestamp, and an audit event.

**Request:** `DRAFT → PENDING_AUTHORIZATION → AUTHORIZED → NOTIFICATIONS_SENT → ACTIVE → COMPLETED`; `DRAFT|PENDING_AUTHORIZATION|AUTHORIZED|NOTIFICATIONS_SENT|ACTIVE → CANCELLED`; `AUTHORIZED|NOTIFICATIONS_SENT|ACTIVE → EXPIRED`. Terminal: `COMPLETED|EXPIRED|CANCELLED`. `ACTIVE` = first acceptance. Uniqueness: one open request per `(incidentId, type)`.

**Recipient:** `PENDING → DELIVERED → VIEWED → ACCEPTED|DECLINED`; any non-terminal → `EXPIRED|FAILED`; `ACCEPTED → REVOKED`.

**Media session:** `REQUESTED → CONSENT_PENDING → AUTHORIZED → CONNECTING → ACTIVE ⇄ PAUSED → COMPLETED`; any non-terminal → `TERMINATED|EXPIRED|FAILED`. For recorded upload the path is `REQUESTED → CONSENT_PENDING → AUTHORIZED → ACTIVE (uploading) → COMPLETED`. Duplicate prevention: unique `(requestId, recipientId, mediaType)` conditional key.

Property tests: no transition outside the table is writable; terminal states are absorbing; revoke after completion cannot reopen access; expired requests reject all participant actions.

---

## 14. Live and recorded media architecture

### 14.1 Recorded (Phase 1)
1. Participant accepts with `recorded_footage_share` consent (incident-scoped).
2. API issues **multipart** upload (part size 16 MB, max parts per limit; max file size agency/platform configurable, default 2 GB; max N files; content-type + extension allow-list `video/mp4`, `video/quicktime`, `video/x-matroska` etc.), short-lived presigned part URLs, SSE-KMS enforced via bucket policy.
3. Client declares SHA-256 per file; server verifies via S3 checksum (`ChecksumSHA256`) on complete; stores `sha256` and `byteSize`.
4. `uploaded` → **quarantine prefix** → malware scan → `CLEAN` moves/flags object; `INFECTED` deletes + audits + notifies; **dispatcher cannot view until CLEAN**.
5. Original preserved immutably; previews/transcodes are derived artifacts (MediaConvert only if cost-justified; Phase 1 can play MP4 natively and skip transcoding).
6. Owner chooses specific clips; UI never lists whole history (the portal only sees what the participant selects from their device).
7. Provenance recorded: `timestampProvenance`, `locationProvenance`, `originType`.
8. Retention via agency policy + legal hold, reusing `retentionExpiresAt` / `retGsi*` conventions.

Malware scanning options (new infra, needs approval; neither exists today):
| Option | Pros | Cons |
|---|---|---|
| **GuardDuty Malware Protection for S3** | Managed, no code | Per-GB cost dominates at video volumes; size limits to confirm |
| ClamAV in Lambda/Fargate | Cheap per scan | We operate signatures/updates; Lambda limits for large files (Fargate task better) |
Recommend GuardDuty for the pilot and re-evaluate on measured volume.

### 14.2 Live (Phase 3; designed now, disabled)
- `VehicleMediaSession` references a KVS signaling channel created through the same helpers as `liveVideo` (`kinesisWebRtcService`), but is a **separate record type** (does not overload `LiveVideoSession.callerPhone`).
- Source classes: `live`, `delayed_live`, `recently_recorded`, `historical`, `simulated`. UI function `sourceLabel()` is the only place labels are produced; **recorded media can never carry `live`** (schema refinement + test).
- Metadata surfaced: start time, camera angle, latency estimate, `lastFrameAt`, health, `consentExpiresAt`, dispatcher terminate, auto-expire, responder grants.
- Smartphone live (optional Phase 1.5): reuse the existing caller-live-video join flow with `originType: "smartphone"`; UI badge reads **"Phone camera — not a vehicle camera."**
- Interior cameras/microphones: not representable in the schema (`cameraAngle` enum: `front|rear|left|right|other_exterior`). Adapters returning anything else are rejected.

---

## 15. Dispatcher dashboard design (iQ Vision → Vehicle Connect)

Tab inside `VisionCommandCenter`; hidden unless flag + entitlement + role.

Panels: **Request composer** (incident link, eligibility result with reasons and exclusion warnings, radius picker limited to agency config, request type limited to available capabilities, notification preview with the exact SMS text, authorize button); **Request monitor** (eligible, sent, delivered, viewed, accepted, declined, expired, failed — counts and anonymous rows); **Media review** (scan status, source class badges, timestamps with provenance, angle, split-screen multi-angle viewer); **Share to responders** (select assigned responders, duration, notes; revoke); **Map** (aggregate/consented-and-accepted points only, labeled by location class; simulated markers visibly tagged); **Integration health** (registry state per manufacturer, last error); **Terminate request**.
No owner PII shown by default; "reveal contact" is not provided in Phase 1.

---

## 16. Responder integration design

Responder dashboard card per grant: incident ref, angle, capture time and provenance, source location (class-labeled), dispatcher note, playback. Access: assignment verified per request; grant TTL short; playback URL minted per play, audited; revocation immediately denies future URL minting; mobile-safe player; responders cannot see unshared media or request lists. No automatic distribution of participant submissions.

---

## 17. AWS infrastructure requirements and operating cost estimates

### 17.1 Reuse vs. new

| Service | Verdict | Justification |
|---|---|---|
| API Gateway, Lambda, DynamoDB, S3, KMS, Secrets Manager, CloudWatch/CloudTrail, EventBridge, SQS, KVS, End User Messaging, SES | **Reuse** existing account services; new resources in new stacks | Per `aws-native-deployment` precedent |
| **Cognito (new participant pool)** | **New** | Cannot reuse admin-only MFA pool (§7.1) |
| **WAF (new web ACL for the public portal host)** | New or extend existing | Public endpoint protection; reuse existing rule groups (Bot Control, rate limits) |
| **CloudFront + ACM + Route 53 for `connect.nexcortiq.us`** | New distribution/record | Needs domain delegation under `nexcortiq.us` (check which account holds the zone) |
| **Malware scanning** | New | Gap (§14.1) |
| **Portal hosting** | ECS (reuse cluster) or static | See §11 |
| ECS Fargate telemetry server + NLB | **Phase 2 only**, not proposed now | Tesla Fleet Telemetry needs persistent mTLS |
| Amazon Location tracker/geofences | **Not used** for participants | Different data class; rule for `rc-tracker-dev` |
| SMS sender | **New sender/campaign needed** | `+13198358230`/10DLC belong to Pre-Arrival and must not be altered; vertical alerts note "never use 10DLC" for mass messaging and use a short code. A new registration has multi-week lead time. Phase 1 runs on simulator/mock |

### 17.2 Estimated monthly cost (rough; verify with AWS Pricing Calculator)

**Pilot scenario (assumptions):** 1 agency, 2,000 enrolled participants, 30 requests/month, ~150 SMS recipients/request → ~4,500 SMS; ~270 uploads/month averaging 300 MB → ~80 GB ingested; 90-day agency retention → ~240 GB stored; no live video.

| Item | Estimate/month |
|---|---|
| SMS (≈ $0.011/segment all-in) | ~$50 |
| 10DLC campaign / sender recurring fees (one-time vetting extra) | ~$10 |
| Malware scan (GuardDuty, ~$0.60/GB) | ~$50 (ClamAV alternative: ~$5) |
| S3 storage + requests | ~$6 |
| DynamoDB on-demand | ~$5 |
| Lambda + API Gateway | ~$5 |
| CloudFront | ~$5 |
| WAF web ACL + rules | ~$12 |
| Cognito (within free tier at this scale; do **not** enable paid advanced-security tier without review) | ~$0 |
| KMS + Secrets Manager | ~$3 |
| Portal hosting: shared task $0 / dedicated Fargate service (2 small tasks) | $0 / ~$35 |
| **Total** | **~$150–$200** |

Directional increments (not committed): Phase 2 telemetry server on Fargate with NLB ~$55–90, plus any Tesla API usage fees (**unknown — must confirm in Tesla's terms**); Phase 3 live KVS WebRTC is low per-session (signaling + TURN minutes + optional stream ingest/storage), typically single-digit dollars per 100 session-hours, plus more Lambda/WAF traffic.

Cost controls: per-agency monthly SMS cap, per-participant weekly request cap, upload size caps, S3 lifecycle to IA/Glacier per retention, admin dashboard showing SMS/storage/streaming cost (directive §23).

---

## 18. Security and privacy assessment

### 18.1 Threats and mitigations

| Threat | Mitigation |
|---|---|
| Unauthorized vehicle tracking | Short-TTL last-point only; no history; no continuous tracking; matching only on authorized request; agency never queries the index; audited counts |
| Unrestricted camera access | Capability registry + enforcement wrapper; incident- and media-type-specific consent; interior cameras unrepresentable |
| Cross-agency exposure | `AGENCY#` keys; IAM separation; token resolver returns minimal data |
| Request impersonation / phishing | Verified agency name on page, signed-in/step-up requirement, link from enrolled phone only, short TTL, "Report suspicious request", safety-first copy; SMS never includes sensitive incident detail |
| Replay / link forwarding | Hash-only token, single recipient, participant session or OTP binding, conditional-write transitions, TTL |
| Credential leakage | Manufacturer tokens in Secrets Manager/KMS only; no secrets in env/files; no JWT/PII/CAD in logs |
| Unauthorized downloads | Private bucket; short-lived presigned GET minted after authz; grants re-verified; playback audited |
| Surveillance outside incidents | No standing access; requests expire; kill switch; rate limits; periodic abuse review; agency exclusions |
| Malicious uploads | Allow-lists, size caps, quarantine, scan, no execution of media server-side beyond scan/derive |
| Retaliation / safety (DV, covert ops) | Default-exclude nature codes and categories (`domestic_disturbance`, DV, covert, protected locations); exceptions need supervisor/agencyadmin + reason + audit |
| SMS abuse / TCPA | Double opt-in, STOP, quiet-hours and frequency caps, per-agency caps, fail-closed opt-out |
| Participant safety | Copy: "Respond only when safely parked. Do not approach." No navigation toward incident; no incident location in notification |
| AI/CJIS fence | **No AI analysis of Vehicle Connect media in Phase 1.** If added later it follows `AI_FEATURE_AUTHORIZED` and `CJIS_AI_AUTHORIZED` gating |

### 18.2 CJIS posture
Aligned controls only (encryption, RBAC, audit, MFA for agency users, retention, access monitoring). **Do not claim CJIS certification** or that commercial AWS "establishes compliance." A formal privacy/security threat assessment (with agency legal review) is a **pre-deployment gate**, tracked in the backlog.

### 18.3 Open legal/policy items (cannot be settled by engineering)
Participant terms and privacy notice; agency MOU template for request authority and retention; state wiretap/recording rules (video only, no audio from vehicle sources — recommend excluding audio entirely in Phase 1 uploads or stripping it); evidence handling and chain-of-custody language; handling of footage showing bystanders; data subject deletion vs. evidentiary retention; minors.

---

## 19. Testing strategy

- **Unit (Vitest):** state-machine tables; consent ledger reducer; eligibility evaluator (priority-alone never eligible, sensitive exclusions); matching (radius, freshness, accuracy, parked unknown, location-class filtering, simulated isolation); capability renderer; adapter enforcement wrapper (each failed check); source-class refinement (recorded ≠ live); token hashing/replay; Zod schemas; flags default-off.
- **Authorization:** wrong role → 403; cross-agency → denied; participant token rejected on every agency route and vice versa; `rcitadmin` denied; `analyst/auditor` read-only; role-isolated dashboard sections; product-vertical users cannot reach PSAP routes (existing tests must stay green).
- **Integration (existing `*.handler.integration.test.ts` style):** end-to-end dispatcher → matching → SMS (`SMS_MOCK`/simulator) → participant accept → upload → scan stub → dispatcher review → responder grant → playback → revoke → denied.
- **Acceptance mapping:** each §28 criterion has a named test (see backlog item QA-1).
- **Simulation harness:** synthetic fleet with all faults from §26 of the directive (offline, stale, moving, owner accept/decline, revoke mid-upload, stream interruption, incident termination, manufacturer outage); simulated entities carry `SIM#` keys and an `isSimulated` marker in every API response and UI badge.
- **Security tests:** fuzz upload metadata, oversized/typed files, token brute-force rate limits, WAF rule tests in staging, IDOR checks on all `{id}` routes, log redaction test.
- **Frontend:** component tests for request page states (expired, revoked, unsupported capability, declined), accessibility, mobile viewport, Lighthouse PWA check.
- **Infra checks per rules:** `sam validate --lint` on each new nested template, `check-iam-novalue-resources.py`, `check-iam-managed-policy-sizes.py --headroom 512`, `infra-template-size-check.sh`.
- **Regression guard:** existing suite (`npm run test`) must pass unchanged; flags default off so existing behavior is untouched.

---

## 20. Manufacturer approval dependencies

| Capability | Dependency | Phase | Blocks Phase 1? |
|---|---|---|---|
| Public portal, enrollment, consent, dispatcher UI, SMS workflow, manual upload, responder sharing, simulation | None external (SMS sender registration for real sends) | 1 | No (sender registration gates *real* SMS only) |
| Tesla developer application | Tesla | 2 | No |
| Written emergency-use authorization | Tesla (founder-led) | 2 | No — **hard gate for any Tesla emergency use** |
| OAuth account linking | Tesla developer approval | 2 | No |
| Vehicle GPS / parked status / Fleet Telemetry | Tesla emergency-use approval + supported interface | 2 | No |
| Direct recorded footage retrieval | Officially supported interface (existence unverified) | 3 | No |
| Live exterior streaming; multi-angle | Officially supported interface (existence unverified) | 3 | No |
| Native app / touchscreen notifications | Tesla-approved channel | 3 | No |

Founder action list (parallel track): Tesla developer registration, emergency-use written authorization request, confirmation of whether any camera interface is on Tesla's roadmap, API fee schedule.

---

## 21. Implementation backlog

Sizes: S ≤ 2d, M ≤ 5d, L ≤ 10d (single engineer). Phase 0 follow-ups come first.

**Phase 0 follow-ups**
- P0-F1 (S) Read add-on/monetization entitlement code; define `VEHICLE_CONNECT` entitlement and agency `config.vehicleConnect`.
- P0-F2 (S) Read realtime/WebSocket stack for dispatcher live updates; decide push vs. polling for request status.
- P0-F3 (S) Confirm DNS zone ownership for `nexcortiq.us` and `connect.` delegation; confirm WAF/CloudFront reuse.
- P0-F4 (M) Privacy & security threat assessment + legal checklist (draft).
- P0-F5 (S) Decisions in §22.

**Phase 1 workstreams**
1. **Foundations (L):** shared package `vehicle-connect` (types, Zod, state machines, authz, registry, token helpers); audit event types; default-off flags + tests; `.env.example`/env scripts.
2. **Infra (L):** data-layer stack, app stack (`Include…=false`), participant Cognito pool + pre-token Lambda, WAF/CloudFront/Route53 (staging only), KMS, evidence bucket, quarantine + scan wiring, SQS, alarms; run all validation scripts.
3. **Participant API (L):** profile, phone verification, vehicles, consent ledger, location report, request resolve/respond, withdraw/delete.
4. **Adapter framework (M):** interface, enforcement wrapper, registry, Manual/Mock/Tesla-scaffold adapters.
5. **Eligibility + matching (M):** eligibility evaluator, cell index, matcher, frequency caps.
6. **Request engine (L):** state machines, create/preview/authorize/terminate, notification builder, SMS integration with fail-closed opt-out, expiry sweeper.
7. **Media (L):** multipart upload, checksum, scan pipeline, review, retention/legal-hold fields, grants.
8. **Dispatcher UI (L):** Vehicle Connect tab, composer, monitor, media review, share, map.
9. **Responder UI + API (M).**
10. **Portal (L):** full page set, PWA shell, request page; accessibility and mobile.
11. **Admin (M):** metrics, flags, registry, entitlements, limits, kill switch.
12. **Simulation (M):** seeded fleet + fault injectors + labeled UI.
13. **QA (M):** E2E workflow, acceptance tests, security tests.
14. **Docs (S):** Tesla prerequisites, runbooks, rollback, agency onboarding for Vehicle Connect.

**Phase 2 / 3 / 4** — as in the directive; each starts only after the corresponding approval row in §20 is satisfied and recorded in the registry (`integrationApprovalDate`, `documentationRef`).

---

## 22. Decisions needed from you

1. **Participant identity:** approve creating a *new, separate* Cognito pool (recommended) vs. other options.
2. **Portal topology:** separate `apps/vehicle-connect-web` (recommended) vs. host-routed route group inside `apps/web`.
3. **Participant-tenancy exception:** accept §7.4 (participant tables are platform-scoped, not `agencyId`-keyed) as an explicit exception to the global DynamoDB rule.
4. **Default-off flags:** confirm the Vehicle Connect exception to the "default ON" policy.
5. **SMS sender:** authorize starting registration of a dedicated sender/campaign (not touching `+13198358230` or the existing 10DLC campaign).
6. **Malware scanning:** GuardDuty (simpler) vs. ClamAV (cheaper, more ops).

---

## 23. Deployment and rollback strategy

**Deploy path:** engineering/staging only (`source scripts/env-api-staging.sh && bash scripts/deploy.sh staging`, isolated Dynamo, `app-staging.rapidcortex.us` and a staging host for the portal). Production (`DeploymentStage=dev` = live) is **not** touched without explicit written approval. `deploy.sh` blocks staging/prod from `/Volumes/*`, so deployment must run from an internal-drive clone with `SAM_BUILD_DIR` on the internal drive.

**Order:** data stack → app stack (flag stack on, all runtime flags off) → portal → enable `SIMULATION` in staging → enable features progressively (portal → manual upload → SMS to allow-listed test numbers → dispatcher UI → responder sharing).

**Rollback levers (fast → slow):**
1. DynamoDB-backed **kill switch** (seconds): blocks new requests, terminates active media sessions, hides participant request pages.
2. Runtime flags back to false (minutes).
3. Parent parameter `IncludeVehicleConnectNestedStack=false` (removes Lambdas/routes; **tables, buckets, user pool retained** via `DeletionPolicy: Retain`).
4. No destructive migrations in Phase 1 (all new tables). Retained resources require `Existing*` parameter workaround on re-create (known AlreadyExists pattern).

**Existing functionality protection:** new stacks only; no edits to existing tables/pools/policies; default-off flags; `VisionHttpFunction` router change is additive and flag-gated; full existing test suite must pass before merge; no changes to Pre-Arrival SMS, Pinpoint number, 10DLC, or CAD write-back.

---

## 24. Phase 1 acceptance criteria traceability

| §28 criterion | Primary components | Test |
|---|---|---|
| Register without native app | Portal, participant pool | E2E-1 |
| Manual vehicle enrollment | Participant API, ManualVehicleAdapter | UT/E2E-1 |
| Simulated CAD incident initiates authorized request | Eligibility, request engine | E2E-2 |
| Eligible simulated/independent participants identified | Matcher, cell index | UT-match, E2E-2 |
| Secure test notification | SMS mock/simulator, token flow | E2E-2 |
| Accept or decline | Respond API, state machine | E2E-3 |
| Upload authorized footage | Multipart, scan stub | E2E-3 |
| Dispatcher reviews footage | Media review, CLEAN gate | E2E-4 |
| Share with assigned responders | Grants, responder authz | E2E-5 |
| Unauthorized users cannot access | Authz suite | AUTHZ-* |
| Expired requests unusable | Expiry sweeper + guard | UT-state, E2E-6 |
| Revoked permissions terminate access | Consent revoke cascade | E2E-7 |
| All significant actions audited | Audit event matrix | UT-audit |
| Unsupported capabilities disabled | Registry + wrapper | UT-registry |
| Existing functionality unaffected | Flags default off, additive changes | Regression suite |

---

*Prepared for review. No production resources, secrets, or manufacturer integrations have been created or activated.*
