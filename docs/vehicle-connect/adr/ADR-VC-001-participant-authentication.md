# ADR-VC-001 — Dedicated Cognito user pool for Vehicle Connect participants

**Status:** Accepted (founder, 2026-11-29)
**Deciders:** Founder
**Related:** ADR-VC-002, ADR-VC-003, ADR-VC-006

## Context
The existing Cognito pool (`us-east-1_0z6tA6WBs`, defined in `infra/nested/stack-app-sam.yaml`) is `AllowAdminCreateUserOnly`, MFA-enforced, advanced-security-enforced, `DeletionPolicy: Retain`, and is the identity source whose JWTs the CAD account (`621957412915`) trusts. Public self-service signup cannot coexist with those properties, and project-boundary RULE 7 forbids changing its MFA/password policy without explicit authorization.

## Decision
Create **`VehicleConnectParticipantUserPool`** (physical name `rapid-cortex-vc-participants-{stage}`), a new pool in a new nested stack. **The existing pool, its clients, groups, triggers, MFA/password policies and CAD trust are not touched.**

### Pool capabilities
| Requirement | Design |
|---|---|
| Public self-registration | Self-signup on; BFF-mediated signup (the portal server calls Cognito; browser never holds an app client secret) |
| Email + password | Min length 12, complexity, breached/disposable-domain checks in pre-sign-up Lambda |
| Email verification | Required; no auto-confirm |
| Mobile verification | Separate Vehicle Connect step (not a login factor). **SMS assistance requests stay blocked until the number is verified** |
| Optional MFA | TOTP and email OTP optional for all; **required for step-up actions** (below). SMS MFA disabled |
| Future passkeys | Choose a Cognito feature tier that supports WebAuthn (**verify tier and price before pool creation**) |
| Password recovery | Verified-email recovery only (not phone) |
| Suspension | `AdminDisableUser` plus `status=SUSPENDED` in `vc-participants`, checked on every API call |
| Deletion | Deletion workflow (ADR-VC-003) then `AdminDeleteUser`; evidence already shared follows agency retention |
| Session revocation | `AdminUserGlobalSignOut` + refresh-token revocation + `sessionEpoch` claim (pre-token-generation trigger) compared server-side. Pattern copied from `field/responder/authz.ts` |
| Abuse prevention / rate limiting | WAF web ACL on the portal distribution and associated with the pool (rate-based, Bot Control/CAPTCHA on signup and sign-in), pre-sign-up Lambda, per-IP/per-email counters (TTL), generic error messages (`PreventUserExistenceErrors`) |

### Tokens and gateway
- **Dedicated app client(s):** one confidential client for the BFF; no shared client with agency apps; no implicit flow.
- **Dedicated API authorization:** the Vehicle Connect HTTP API(s) use a JWT authorizer bound to the participant pool issuer and the participant client ID only. A participant token cannot satisfy any existing agency authorizer, and an agency token cannot satisfy this one.
- **Validated on every request:** issuer, client ID/audience, `token_use=access`, expiry, group `VC_PARTICIPANT`, `custom:principal=participant`, `sessionEpoch`, and (where used) scopes. Gateway JWT authorizer validates issuer/audience/expiry/scopes; in-Lambda checks cover token type, group, principal and epoch.
- Participant tokens carry **no `custom:role`, no `custom:agencyId`**. `normalizeSessionRole()` must never map them to any role (negative test required).
- Access tokens ≤ 15 minutes; refresh ≤ 7 days; tokens live only in `HttpOnly; Secure; SameSite=Strict`, host-only `__Host-` cookies set by the BFF (ADR-VC-002).

### Step-up (stronger authentication or recent reauth)
Sensitive actions require `auth_time` within 10 minutes (configurable) **and** a second factor if the participant has one enrolled; otherwise reauth by password. Sensitive actions: manufacturer account linking, location-permission changes, live-camera authorization, phone-number change, account deletion, consent revocation of all. Failure returns `401 REAUTH_REQUIRED`.

### Tesla
Tesla OAuth links a manufacturer account **to an existing participant**. It is never a sign-in method and never creates a participant. OAuth `state` is bound to the participant session and a step-up check.

### SMS authentication
No SMS authentication in any environment unless an **independently approved authentication sender** exists (ADR-VC-006). Development uses the simulator/dev inbox.

## Consequences
- New Cognito resources, triggers, WAF association and KMS/Secrets entries (all `Retain`). Cost: see Phase 0 §17.
- Two identity systems to operate; no shared users, no federation with the agency pool.
- Account deletion must coordinate Cognito, DynamoDB, Secrets Manager (manufacturer tokens) and notification suppression.

## Policy exceptions
None. This adds a pool rather than altering one. (`custom:principal` is a claim, not a new RBAC role, so the "do not add roles" rule is unaffected.)

## Open verification items
Cognito tier/pricing for passkeys, pre-token-generation V2 for access-token claims, and WAF association behavior with the chosen tier.
