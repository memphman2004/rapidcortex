# Tesla Fleet API Registration & Vehicle Connect Configuration Guide

**Status:** Implemented in code and exercised only with simulated fixtures. **NOT deployed. Zero external Tesla requests are enabled.**
**Tesla developer application:** the registration was submitted twice and was **not** approved. Nothing in this repository assumes it has been. Continue with mocks, simulated telemetry, synthetic locations, simulated OAuth and simulated camera sessions only.
**AWS Account Boundary:** `158961537080` (`nexcortiq-prod`, `us-east-1`). Never `621957412915`.

Related documents: [`FEATURE-FLAGS.md`](./FEATURE-FLAGS.md), [`SECURITY-CONTROLS.md`](./SECURITY-CONTROLS.md), [`MANUFACTURER-APPROVALS.md`](./MANUFACTURER-APPROVALS.md), [`adr/ADR-VC-007-proposed-additional-policy-exceptions.md`](./adr/ADR-VC-007-proposed-additional-policy-exceptions.md).

---

## 0. Status vocabulary

Every capability in this document is classified with exactly one of these terms. They are independent: a higher level never implies a lower one, and no flag can stand in for another.

| Term | Meaning |
|---|---|
| **Implemented** | Code exists, is covered by tests, and fails closed. Says nothing about whether Tesla supports or has approved it. |
| **Simulated** | Exercised only against mocks/fixtures in tests or local development. No real Tesla request has ever been made. |
| **Technically verified** | An officially documented Tesla interface was confirmed to work, independently of this codebase (`TESLA_LIVE_CAMERA_TECHNICALLY_VERIFIED`, `technicalVerificationStatus: "verified"`). Nothing is technically verified today. |
| **Manufacturer-approved** | A dual-control `ManufacturerApprovalRecord` exists, naming the capability and region, backed by Tesla's written authorization. None exists today. |
| **Unsupported** | No Tesla-confirmed interface exists. The operation returns `INTERFACE_NOT_VERIFIED` and makes no request. |
| **Production-disabled** | Disabled in every production-class stage (`dev`, `prod`, `pilot`, unknown) regardless of flags, until a human-issued `VC-PROD-APPROVAL-YYYY-MM-DD-XXXXXX` reference exists. |

### Current classification

| Capability | Implemented | Simulated | Technically verified | Manufacturer-approved | Unsupported | Production-disabled |
|---|---|---|---|---|---|---|
| Public key hosting (`.well-known`) | yes | yes | no | no | no | yes |
| Partner account registration | yes | yes | no | no | no | yes |
| OAuth account linking | yes | yes | no | no | no | yes |
| Token refresh / rotation | yes | yes | no | no | no | yes |
| `list_vehicles` | yes | yes | no | no | no | yes |
| `get_vehicle_location` | yes | yes | no | no | no | yes |
| Fleet Telemetry (`configure_fleet_telemetry`) | no (dependency docs only) | no | no | no | **yes** | yes |
| Live exterior camera (`live_camera_access`) | authorization layers only | yes | no | no | **yes** | yes |
| Direct Tesla recording retrieval | no | no | no | no | **yes** | yes |
| Vehicle commands (any) | **prohibited, never implemented** | n/a | n/a | n/a | n/a | n/a |
| Manual footage upload | separate platform feature, independent of Tesla | yes | n/a | not required | no | yes |

---

## 1. Suitability Confirmation for Proposed Tesla Developer Portal URLs

All four proposed URLs are compatible with the architecture. (Suitability only. It does not mean Tesla has accepted the application.)

| Tesla Portal Field | Proposed Value | Notes |
| --- | --- | --- |
| **Allowed Origin** | `https://connect.nexcortiq.us` | Matches `ADR-VC-002`, no trailing slash, no manufacturer trademark, isolated on its own subdomain separate from marketing and the PSAP console. Optionally add `https://connect-staging.nexcortiq.us` (and its callback) if staging OAuth should use the same Tesla app. |
| **OAuth Redirect URI** | `https://connect.nexcortiq.us/api/auth/tesla/callback` | Implemented in `apps/vehicle-connect/app/api/auth/tesla/callback/route.ts`. Moving from static bootstrap to dynamic SSR needs no URL change in Tesla's portal. |
| **Tesla Fleet API (North America)** | `https://fleet-api.prd.na.vn.cloud.tesla.com` | Canonical regional base URL and OAuth `audience`. Browser redirects go to `https://auth.tesla.com/oauth2/v3/authorize`; server-side token exchange goes to `https://fleet-auth.prd.vn.cloud.tesla.com/oauth2/v3/token`. EU/CN hosts are intentionally not allowed. |
| **Public Key Endpoint** | `https://connect.nexcortiq.us/.well-known/appspecific/com.tesla.3p.public-key.pem` | Fetched by Tesla during `POST /api/1/partner_accounts` and used for Virtual Key pairing (`https://tesla.com/_ak/connect.nexcortiq.us`). |

---

## 2. Security & OAuth Architecture Summary

1. **Account linking only (`ADR-VC-001`).** Tesla OAuth never logs a user in. `POST /api/auth/tesla/start` requires a valid `__Host-vc_session` for the participant pool (the PSAP pool `us-east-1_0z6tA6WBs` is rejected) and recent step-up authentication (`auth_time <= 600s`).
2. **State + PKCE S256 + cookie binding (`ADR-VC-002`).** 256-bit single-use `state`, a separate browser-binding cookie, and an S256 PKCE verifier stored KMS-envelope-encrypted. The callback consumes the state record first (a replay finds nothing), compares the binding in constant time, checks the signed-in participant matches the one that started the flow, and only then exchanges the code server-side. `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `303` to `/vehicles/connect/tesla`.
3. **KMS envelope encryption + refresh-token rotation (`ADR-VC-003`).** Access and refresh tokens are sealed with AES-256-GCM data keys bound to purpose, participant, connection, manufacturer and `tokenGeneration`. Refresh takes a 15-second lease on the generation, replaces **both** tokens under `generation + 1`, and commits atomically. See section 4.5.
4. **Everything off until approved (`ADR-VC-004`).** Every Vehicle Connect and Tesla flag defaults to `false`. `TESLA_LIVE_HTTP_ENABLED=false` blocks every outbound request to Tesla. One gate, `resolveVehicleConnectGate`, decides every feature; see [`FEATURE-FLAGS.md`](./FEATURE-FLAGS.md).
5. **One network path.** Every Tesla destination is pinned by `assertAllowedTeslaUrl` (host, scheme, path, no credentials/ports/fragments), every request uses `redirect: "error"`, an 8-second timeout and a 512 KB response cap. See [`SECURITY-CONTROLS.md`](./SECURITY-CONTROLS.md).

---

## 3. Runbook Sequence (execute only after explicit human authorization)

Nothing below may be run on the strength of this document alone. Real Tesla OAuth enrollment, Fleet API requests, vehicle tracking, commands, camera access, recording retrieval and real emergency notifications are **not authorized**.

1. **Submit / resubmit the Tesla Developer Portal application** with the four URLs above. Store `clientId` and `clientSecret` in `rapid-cortex/vehicle-connect/tesla-oauth-{stage}` via AWS CLI, never in git or `.env`. *(Two submissions have not been approved. Do not proceed until Tesla confirms approval in writing.)*
2. **Generate the EC `secp256r1` key pair** (`scripts/bootstrap-tesla-fleet-keypair.sh`, founder authorization required).
3. **Publish the public key only** to the `.well-known` endpoint (`scripts/vehicle-connect-publish-public-key.sh`).
4. **Register the partner account** with `TeslaPartnerService.registerPartnerAccount`. It refuses unless `TESLA_LIVE_HTTP_ENABLED`, `VEHICLE_CONNECT_ENABLED`, `VEHICLE_CONNECT_TESLA_ENABLED` and `VEHICLE_CONNECT_TESLA_PUBLIC_KEY_ENABLED` are all on, no kill switch is active, and (in production-class stages) a valid production approval reference exists. All checks run before any secret is read.
5. **Emergency capabilities remain OFF** until Tesla provides written emergency-use authorization and two distinct platform approvers activate a `ManufacturerApprovalRecord`.

---

## 4. OAuth Scopes and the Server-Side Operation Allowlist

Source of truth: `packages/shared/src/vehicle-connect/tesla/operation-policy.ts` and `.../network-policy.ts`.

### 4.1 Scope policy

| Scope | Declared on portal app | Requested at enrollment | Accepted when granted |
|---|---|---|---|
| `openid` | yes | **yes** | yes |
| `offline_access` | yes | **yes** | yes |
| `vehicle_device_data` | yes | **yes** | yes |
| `vehicle_location` | yes | **yes** | yes |
| `vehicle_cmds` | yes (proposed, for Live Camera only) | **never** | **never** |
| `vehicle_charging_cmds`, `energy_cmds`, `energy_device_data`, `user_data` | no | never | never |
| `profile`, `email`, `ou_code` | n/a | no | tolerated, never persisted |

`vehicle_cmds` is prohibited at enrollment. Tesla's `vehicle_cmds` also covers vehicle commands, not only camera sharing, so the code treats it as a step-up that stays closed (`TESLA_CAMERA_STEP_UP_WORKFLOW_APPROVED = false`, a code constant that cannot be set from the environment). `resolveTeslaAuthorizationScopes({ purpose: "enrollment" })` throws if the configured set leaves the allowlist, the start-request schema is `.strict()` (no client-supplied scope), and a Secrets Manager scope override is validated against the same allowlist.

### 4.2 How granted scopes are determined (Tesla documented behavior)

Tesla's documentation (FAQ) says the granted scopes are carried in the **access token's `scp` claim**. The token response has no documented `scope` field, and an omitted scope field must therefore never be read as "nothing extra was granted".

- `determineGrantedScopes` reads the `scp` claim first and also accepts a body `scope` string if present. When both exist, the **union** is judged, so a benign body value can never mask a forbidden claim.
- If neither can be read (opaque token, no claim), the result is `null` and the callback **fails closed**: nothing is persisted.
- `evaluateGrantedScopes` then returns `forbidden_scope`, `unexpected_scope` or `missing_required_scope`, or `ok` with only allowlisted scopes retained.
- Tesla's authorize parameters `prompt_missing_scopes=true` and `require_requested_scopes=true` are sent so the participant cannot silently untick `vehicle_location`.

A token with an unauthorized scope never becomes usable: on callback the connection is not written; on refresh Tesla has already rotated the single-use refresh token, so the new tokens are discarded and the connection is set to `reauth_required`.

### 4.3 Allowlisted operations (closed set)

| Operation | Method / path | Scope | Status |
|---|---|---|---|
| `list_vehicles` | `GET /api/1/vehicles` | `vehicle_device_data` | mapped |
| `get_vehicle_location` | `GET /api/1/vehicles/{vehicleId}/vehicle_data?endpoints=location_data` | `vehicle_location` | mapped, emergency-gated, incident consent |
| `configure_fleet_telemetry` | none | `vehicle_device_data` | **unmapped** (interface unverified) |
| `live_camera_access` | none | `vehicle_cmds` | **unmapped** (interface unverified) |

`TeslaFleetOperationExecutor` is the **exclusive** Fleet API data path. It has no generic request or command method. Callers pass an operation id and a strict parameter object; method, path and query are fixed by the policy table; `vehicleId` is `[A-Za-z0-9]{1,32}`. A static test fails if any other file in Vehicle Connect names a Tesla host or `/api/1/` path, or references a fetch implementation outside the three pinned services (OAuth, executor, partner registration).

Check order, with **no network call before the last step**: allowlist, strict params, camera layers (camera only), unified gate, purpose consent and incident-bound consent, active connection and granted scope, mapped endpoint (host pin), `TESLA_LIVE_HTTP_ENABLED` and kill-switch recheck, rate limit, then the request (`redirect: "error"`, timeout, bounded body).

### 4.4 Prohibited commands

A defense-in-depth catalogue used only to label audit events; it never permits anything and unlisted names are denied the same way. Categories: lock/unlock, remote start, driver management, vehicle movement, climate, charging, closures, horn/flash/media, software/power, wake. Each attempt returns `COMMAND_PROHIBITED`, emits `vehicle_connect.tesla.operation_blocked`, and makes **zero** requests (also when disguised as a path such as `/api/1/vehicles/1/command/door_unlock`).

### 4.5 Callback and refresh handling

| Situation | Behavior |
|---|---|
| Forbidden scope in token | `SCOPE_POLICY_VIOLATION`, nothing stored, audit event |
| Unexpected extra scope | same |
| Missing required scope | same |
| Scopes undeterminable | same (fail closed) |
| Invalid, tampered, unknown or expired `state` | `INVALID_OR_EXPIRED_STATE`, no network call |
| Callback replay | state already consumed, no second exchange |
| Callback in another participant's session | `PARTICIPANT_MISMATCH` (403), state burned, no exchange |
| Tesla authorization error / denial | generic denial, state consumed |
| Expired authorization code (`invalid_auth_code`) | `TOKEN_EXCHANGE_FAILED`, nothing stored |
| Refresh 401 / `invalid_grant` / `login_required` / `invalid_token` | connection `reauth_required` (expired, revoked, cycled or password reset) |
| Refresh 429 / 5xx / timeout | transient; connection untouched |
| Refresh returns out-of-policy scopes | tokens discarded, `reauth_required`, audit event |
| Concurrent refresh | one upstream call; the loser reuses the rotated generation or gets `TOKEN_REFRESH_CONFLICT` |
| Revoked participant connection | unusable, no network call |

Codes, tokens, client secrets and upstream error text never appear in logs or audit details (the audit pipeline redacts, and upstream errors are reduced to a short safe token).

### 4.6 Live camera preconditions

See [`MANUFACTURER-APPROVALS.md`](./MANUFACTURER-APPROVALS.md) section 3 for the twelve layers. Even when all twelve pass, `live_camera_access` returns `INTERFACE_NOT_VERIFIED`, because no Tesla-supported camera endpoint is mapped. An endpoint is added only after Tesla documents one and the change is reviewed. If Tesla offers a camera-only permission it should replace `vehicle_cmds`.

### 4.7 Open items before registration can be finalized

- Tesla has not approved the developer application. Resubmission content must not claim capabilities that are not implemented.
- Ask Tesla whether a camera-only scope or interface exists. If `vehicle_cmds` cannot be declared without granting broader command access to the app, prefer not declaring it.
- Fleet Telemetry also needs the virtual key and signed commands (vehicle-command protocol), which are not plain REST. See [`MANUFACTURER-APPROVALS.md`](./MANUFACTURER-APPROVALS.md) section 5.

---

## 5. Test coverage map

| Area | Tests |
|---|---|
| Scope evaluation, JWT `scp`, URL policy, consent, 12 camera layers | `packages/shared/src/vehicle-connect/tesla/tesla-policy.test.ts` |
| OAuth callback/refresh hardening, replay, tampering, participant binding, concurrency | `apps/api/src/__tests__/vehicle-connect/tesla-oauth-security.test.ts` |
| Operation allowlist, injection, prohibited commands, executor transport | `.../tesla-operation-allowlist.test.ts` |
| Zero-request guarantees, camera never reaches the network, static scan, env inventory | `.../tesla-network-isolation.test.ts` |
| Dual control, revocation/expiry, session termination, flag-change audit | `.../manufacturer-approval-workflow.test.ts` |
| Registration architecture, PKCE flow, partner service, route handlers | `.../tesla-fleet-architecture.test.ts` |
