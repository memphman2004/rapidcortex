# Tesla Fleet API Registration & Vehicle Connect Configuration Guide

**Status:** Configured in codebase; **NOT deployed** and **zero external API calls enabled** pending approval.  
**AWS Account Boundary:** `158961537080` (`nexcortiq-prod`, `us-east-1`) — never `621957412915`.

---

## 1. Suitability Confirmation for Proposed Tesla Developer Portal URLs

All four proposed URLs are **confirmed compatible and architecturally sound** for finalizing the Tesla Fleet API application registration:

| Tesla Portal Field | Proposed Value | Verdict & Architectural Notes |
| --- | --- | --- |
| **Allowed Origin** | `https://connect.nexcortiq.us` | **Suitable.** Matches `ADR-VC-002`, contains no manufacturer trademark, has no trailing slash, and is isolated on its own subdomain/CloudFront distribution separate from `www.nexcortiq.us` (marketing) and `app.rapidcortex.us` (PSAP console). *Optional pre-submit recommendation:* Also add `https://connect-staging.nexcortiq.us` under Allowed Origins (and `https://connect-staging.nexcortiq.us/api/auth/tesla/callback` under Redirect URIs) if you want engineering staging OAuth tests on the same Tesla app rather than a second staging Tesla app. |
| **OAuth Redirect URI** | `https://connect.nexcortiq.us/api/auth/tesla/callback` | **Suitable.** Currently reserved as an inert `no-store` placeholder in `rapid-cortex-vehicle-connect-domain` (`infra/vehicle-connect-domain.yaml`) and implemented as a Next.js App Router Route Handler in `apps/vehicle-connect/app/api/auth/tesla/callback/route.ts`. Upgrading from static bootstrap to dynamic SSR/BFF requires **zero URL changes** in Tesla's portal (only adding the `/api/*` `Managed-CachingDisabled` CloudFront behavior in `infra/vehicle-connect-portal-hosting.yaml`). |
| **Tesla Fleet API (North America)** | `https://fleet-api.prd.na.vn.cloud.tesla.com` | **Suitable.** Canonical North America regional Fleet API base URL and OAuth `audience` value. User browser redirects go to `https://auth.tesla.com/oauth2/v3/authorize`, and server-side token exchanges go to `https://fleet-auth.prd.vn.cloud.tesla.com/oauth2/v3/token` with `audience=https://fleet-api.prd.na.vn.cloud.tesla.com`. |
| **Public Key Endpoint** | `https://connect.nexcortiq.us/.well-known/appspecific/com.tesla.3p.public-key.pem` | **Suitable.** Exact path fetched by Tesla during `POST /api/1/partner_accounts` (`{ "domain": "connect.nexcortiq.us" }`) and Virtual Key pairing (`https://tesla.com/_ak/connect.nexcortiq.us`). Supported both on the current S3/CloudFront bootstrap (`scripts/vehicle-connect-publish-public-key.sh`) and on the dynamic portal (`apps/vehicle-connect/app/.well-known/appspecific/com.tesla.3p.public-key.pem/route.ts`) with a Priority-0 WAF Allow rule. |

---

## 2. Security & OAuth Architecture Summary

1. **Account Linking Only (`ADR-VC-001`):**
   - Tesla OAuth **never** logs a user in or creates a NexCort iQ participant account.
   - `POST /api/auth/tesla/start` requires a valid `__Host-vc_session` cookie issued for `VehicleConnectParticipantUserPool` (explicitly rejecting PSAP Cognito pool `us-east-1_0z6tA6WBs`) and recent step-up authentication (`auth_time <= 600s`).
2. **State + PKCE S256 + Cross-Site Cookie Binding (`ADR-VC-002`):**
   - `startOAuthLinking` generates 256-bit `state`, 256-bit `browserBindingCookieValue`, and RFC 7636 PKCE `code_verifier` / `S256` `code_challenge`.
   - Only SHA-256 digests (`stateHash`, `browserBindingHash`) and KMS-envelope-encrypted `encryptedCodeVerifier` are stored in `vc-oauth-state` (10-minute TTL).
   - Because `__Host-vc_session` uses `SameSite=Strict`, `POST /api/auth/tesla/start` sets a short-lived single-use `__Host-vc_tesla_state` cookie (`HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=600`).
   - `GET /api/auth/tesla/callback` atomically deletes the state record (`DeleteCommand` with `ConditionExpression`), verifies `browserBindingHash` in constant time, immediately expires `__Host-vc_tesla_state`, exchanges `code` + `code_verifier` server-side, sets `Cache-Control: no-store` and `Referrer-Policy: no-referrer`, and `303`-redirects to `/vehicles/connect/tesla` so `code`/`state` never linger in browser history.
3. **KMS Envelope Encryption + Refresh-Token Rotation (`ADR-VC-003`):**
   - Client secrets and EC private keys live in AWS Secrets Manager encrypted with `VehicleConnectTokensKmsKey` (`infra/nested/stack-data-layer-vehicle-connect.yaml`).
   - Participant `access_token` and `refresh_token` are sealed with `AES-256-GCM` data keys from `VehicleConnectTokensKmsKey`, binding `purpose`, `participantId:connectionId`, `manufacturer`, and `tokenGeneration` in both KMS `EncryptionContext` and GCM `AAD`.
   - `TeslaOAuthService.refreshRotatingTokens` acquires a 15-second DynamoDB lease on `tokenGeneration`, exchanges `grant_type=refresh_token`, seals both the new `access_token` and rotated `refresh_token` under `tokenGeneration + 1`, and commits atomically. Concurrent callers reuse the newly rotated generation instead of replaying a consumed refresh token; `invalid_grant` transitions the connection cleanly to `reauth_required`.
4. **Emergency Integration Hard-Disabled Until Written Authorization (`ADR-VC-004`):**
   - Every `VEHICLE_CONNECT_*` and `TESLA_*` flag defaults to `false`.
   - `TESLA_LIVE_HTTP_ENABLED` defaults to `false`, blocking all outbound HTTP calls to `tesla.com` until explicitly enabled.
   - `TeslaVehicleAdapter` blocks `getVehicleLocation`, `subscribeToTelemetry`, `requestRecordedFootage`, and `requestLiveStream` unless **all** flags are enabled, capability state is `available`, **and** an unrevoked dual-control `ManufacturerApprovalRecord` (`approvedBy !== secondApprover`, `agreementRef`, 64-hex `agreementSha256`) exists in `vc-registry`.

---

## 3. Authorized Runbook Sequence (Execute Only After Explicit Approval)

1. **Submit Tesla Developer Portal Application** using the four confirmed URLs above; store `clientId` and `clientSecret` into `rapid-cortex/vehicle-connect/tesla-oauth-{stage}` via AWS CLI (never in git or `.env`).
2. **Generate EC `secp256r1` (`prime256v1`) Key Pair (when authorized):**
   ```bash
   AWS_PROFILE=rapid-cortex bash scripts/bootstrap-tesla-fleet-keypair.sh \
     --store-in-secrets-manager \
     --i-have-founder-authorization \
     --stage prod \
     --export-public-key /tmp/com.tesla.3p.public-key.pem
   ```
3. **Publish Public Key Only to `.well-known` Endpoint (when authorized):**
   ```bash
   AWS_PROFILE=rapid-cortex bash scripts/vehicle-connect-publish-public-key.sh \
     /tmp/com.tesla.3p.public-key.pem
   rm -f /tmp/com.tesla.3p.public-key.pem
   ```
4. **Register Partner Account in North America Region (once approved & `TESLA_LIVE_HTTP_ENABLED=true`):**
   - Invoke `TeslaPartnerService.registerPartnerAccount` (`POST https://fleet-api.prd.na.vn.cloud.tesla.com/api/1/partner_accounts` with `{"domain": "connect.nexcortiq.us"}`).
5. **Emergency Capabilities Remain OFF** until Tesla provides written emergency-use authorization and two distinct `rcsuperadmin` / legal officers record the `ManufacturerApprovalRecord` in `vc-registry`.

---

## 4. Scopes and Server-Side Operation Allowlist

Source of truth: `packages/shared/src/vehicle-connect/tesla-operation-policy.ts`.

### 4.1 Declared on the Tesla portal vs. requested at enrollment

| Scope | Declared on portal app | Requested during participant OAuth |
|---|---|---|
| `vehicle_device_data` | yes | **yes** |
| `vehicle_location` | yes | **yes** |
| `vehicle_cmds` | yes (proposed Live Camera access only) | **never** until the step-up gate below opens |

Enrollment scopes are `openid offline_access vehicle_device_data vehicle_location`. `resolveTeslaAuthorizationScopes({ purpose: "enrollment" })` throws if the configured scope set contains anything outside that allowlist, so `vehicle_cmds` cannot reach the authorization URL through Secrets Manager config, the start-request body (the schema is `.strict()`), or code. If Tesla ever grants a forbidden scope anyway, the callback persists nothing and audits `vehicle_connect.tesla.scope_policy_violation`. On refresh, the connection is moved to `reauth_required` (the token has already rotated at Tesla).

Tesla's `vehicle_cmds` scope covers far more than camera sharing. Declaring it on the portal is a registration requirement only. It grants Vehicle Connect no behavior.

### 4.2 Allowlisted operations (closed set)

| Operation | Method / path | Scope | Status |
|---|---|---|---|
| `list_vehicles` | `GET /api/1/vehicles` | `vehicle_device_data` | mapped |
| `get_vehicle_location` | `GET /api/1/vehicles/{vehicleId}/vehicle_data?endpoints=location_data` | `vehicle_location` | mapped, emergency-gated, incident consent |
| `configure_fleet_telemetry` | none | `vehicle_device_data` | no endpoint mapped (interface unverified) |
| `live_camera_access` | none | `vehicle_cmds` | no endpoint mapped (interface unverified) |

`TeslaFleetOperationExecutor` is the only code path that sends Fleet API data requests. It has no generic request or command method. Callers pass an operation id and a strict parameter object. Method, path and query are fixed in the policy table. `vehicleId` is `[A-Za-z0-9]{1,32}`, so no path or query injection is possible.

Check order, with no network call before the last step: allowlist, strict params, feature gate, incident-bound consent, active connection and granted scope, mapped endpoint, `TESLA_LIVE_HTTP_ENABLED`.

### 4.3 Prohibited commands

The prohibited list is a defense-in-depth catalogue used to label audit events. It never permits anything. Unlisted names are denied just the same. Categories:

- Lock/unlock (`door_unlock`, `door_lock`)
- Remote start (`remote_start_drive`)
- Driver management (`add_driver`, `remove_driver`, ...)
- Vehicle movement (`autopark_request`, `trigger_homelink`, ...)
- Climate (`auto_conditioning_start`, `set_temps`, ...)
- Charging
- Windows, trunk and other closures
- Horn, flash and media
- Software and power
- Wake

Each attempt returns `COMMAND_PROHIBITED` and emits `vehicle_connect.tesla.operation_blocked`.

### 4.4 Live camera preconditions (all required; every one defaults OFF)

1. Technical verification: `TESLA_LIVE_CAMERA_TECHNICALLY_VERIFIED=true`, set only after Tesla confirms a supported camera-sharing interface. Also needs `VEHICLE_CONNECT_ENABLED`, `VEHICLE_CONNECT_LIVE_VIDEO_ENABLED` and `TESLA_LIVE_VIDEO_ENABLED`.
2. Written manufacturer authorization: dual-control `ManufacturerApprovalRecord` that lists `liveExteriorVideo`, and capability state `available`.
3. Incident-specific participant consent: an unrevoked, unexpired record for this participant, this incident and the explicit `liveExteriorVideo` capability. There is no wildcard, and a boolean flag is not accepted.
4. A `vehicle_cmds` grant, obtainable only through the step-up (`purpose: "camera_scope_elevation"`), which requires the `tesla_vehicle_cmds_scope` gate (the same as the live-video gate).

Even with all four satisfied, `live_camera_access` returns `INTERFACE_NOT_VERIFIED`. No Tesla camera endpoint is mapped, and one is added to the policy table only after Tesla supplies it and the change is reviewed.

### 4.5 Open items before registration is finalized

- Tesla's portal scope descriptions should be reviewed. If it cannot declare `vehicle_cmds` without giving broader command access to the app, ask Tesla for a camera-only scope or interface.
- Telemetry (`configure_fleet_telemetry`) has no endpoint mapped for the same reason. Fleet Telemetry also needs the virtual key and signed commands, which go through Tesla's vehicle-command protocol and are not plain REST.
