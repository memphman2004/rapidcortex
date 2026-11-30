# Vehicle Connect — Tesla Security Controls

Scope: the Tesla integration inside `apps/api/src/vehicle-connect/tesla`, `packages/shared/src/vehicle-connect/{platform,tesla}` and the `apps/vehicle-connect` BFF. Everything is currently **simulated only**; see the status vocabulary in [`TESLA-FLEET-API-REGISTRATION.md`](./TESLA-FLEET-API-REGISTRATION.md).

## 1. Network isolation

| Control | Implementation |
|---|---|
| Fixed approved hosts per endpoint kind | `network-policy.ts`: `auth.tesla.com` (authorize), `fleet-auth.prd.vn.cloud.tesla.com` (token), `fleet-api.prd.na.vn.cloud.tesla.com` (Fleet API, partner registration), `connect.nexcortiq.us` (public key only) |
| https only, no credentials, ports or fragments | `assertAllowedTeslaUrl` |
| Exact paths for OAuth/partner endpoints | `/oauth2/v3/authorize`, `/oauth2/v3/token`, `/api/1/partner_accounts`, the `.well-known` key path |
| Fleet API paths under `/api/1/`, no traversal | raw and normalized path both checked, so `..` and `%2e%2e` are refused rather than silently rewritten |
| No unexpected redirects | every request sets `redirect: "error"` |
| Timeouts and size | 8 s `AbortSignal.timeout`, 512 KB response cap (`TESLA_HTTP_LIMITS`) |
| No arbitrary endpoint, method or URL | `TeslaFleetOperationExecutor` takes an operation id plus strict params; there is no generic request or command method |
| No generic command proxy | prohibited commands (and any unknown id, also when disguised as a path) are denied with zero requests |
| Rate limiting | per participant and operation (`createInMemoryTeslaRateLimiter`). **In-memory only: a shared limiter is a staging blocker** |
| Secure errors | upstream errors reduced to a short safe token; transport errors never echo URLs, tokens or bodies |
| Audited decisions | every denial emits an audit event; allowed operations emit `operation_executed` |
| Alternative request paths | a static test fails if another Vehicle Connect file names a Tesla host or `/api/1/`, or references a fetch implementation outside the OAuth, executor and partner services |

`TESLA_LIVE_HTTP_ENABLED=false` (default) makes every one of these services refuse before any lease, decrypt, secret read or request.

## 2. Authorization layering

1. Unified gate (`resolveVehicleConnectGate`): kill switches, flags, stage, production approval, entitlement, registry, dual-control approval, step-up approval.
2. Purpose consent (`manufacturer_data_access`, plus `live_video_sharing` for camera) and an incident-bound consent record for the specific capability.
3. Connection active and holding the operation's scope.
4. Mapped, verified Tesla endpoint.
5. `TESLA_LIVE_HTTP_ENABLED` and a final kill-switch recheck, then the rate limit.

Live camera adds the twelve-layer model ([`MANUFACTURER-APPROVALS.md`](./MANUFACTURER-APPROVALS.md)). Agency identity is taken from the verified session, never from URL parameters. Participant tables are platform-scoped by design (`ADR-VC-003`).

## 3. OAuth

Scope policy, callback/refresh behavior and the Tesla-documented scope source (`scp` claim) are in [`TESLA-FLEET-API-REGISTRATION.md`](./TESLA-FLEET-API-REGISTRATION.md) sections 4.1, 4.2 and 4.5. Key points: `vehicle_cmds` is prohibited at enrollment; undeterminable scopes fail closed; state is single-use; the callback must belong to the signed-in participant; refresh tokens are single-use and both tokens rotate together under a lease.

## 4. Secrets and logging

- Client secrets and EC private keys live only in Secrets Manager; participant tokens only as KMS-envelope ciphertext. Manufacturer credentials are never stored in approval records (schema rejects credential-looking text).
- Audit details contain identifiers, outcomes and short codes only. The audit pipeline redacts any key containing token, secret, session, link, refresh, credential and similar (and the exact key `code`). Detail keys are therefore named so they survive redaction (`generation`, `rotated`, `failureCode`, `policyCode`, `terminatedRef`).
- No authorization codes, access/refresh tokens, client secrets or upstream error text are logged. Tests assert this.

## 5. Kill switches

Global, per-manufacturer and per-agency kill switches are evaluated first by the gate, re-checked by the executor immediately before the network, and cause `terminateAffectedSessions` to run when an approval is revoked or expires.

## 6. Test matrix (security regression)

| Requirement | Test file |
|---|---|
| Forbidden / unexpected / missing enrollment and refresh scopes, undeterminable scopes | `tesla-oauth-security.test.ts`, `tesla-policy.test.ts` |
| Concurrent refresh, rotation, expired / revoked authorization, 429/5xx | `tesla-oauth-security.test.ts` |
| Callback replay, state tampering/expiry, wrong participant | `tesla-oauth-security.test.ts` |
| Cross-participant connection use, unauthorized participant | `tesla-operation-allowlist.test.ts` |
| Expired / revoked / undocumented / self-approved approvals, flag-change audit | `manufacturer-approval-workflow.test.ts`, `tesla-policy.test.ts`, `tesla-network-isolation.test.ts` |
| Expired / revoked consent, incident closure, unauthorized camera requests | `tesla-policy.test.ts`, `tesla-network-isolation.test.ts` |
| Disabled parent / manufacturer flags, global and manufacturer kill switch | `tesla-network-isolation.test.ts`, `tesla-oauth-security.test.ts` |
| Prohibited commands, arbitrary endpoint injection, redirects, timeouts, oversized bodies | `tesla-operation-allowlist.test.ts`, `tesla-policy.test.ts` |
| Zero external requests for every denial | `tesla-network-isolation.test.ts` (fetch mock `not.toHaveBeenCalled`) |
