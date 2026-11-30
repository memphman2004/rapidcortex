# ADR-VC-006 — Dedicated SMS origination identity and 10DLC campaign

**Status:** Accepted (founder, 2026-11-29)
**Related:** ADR-VC-001, ADR-VC-004

## Decision
Vehicle Connect gets its **own origination identity, own 10DLC campaign, own opt-out list, own configuration set, own consent records and own templates.** The founder manages the sender and campaign registration. **No real participant SMS is sent until the campaign and sender are approved and configured.**

### Must not be touched
`+13198358230`; Pre-Arrival iQ messaging, its 10DLC registration, opt-in records, sender configs and templates.

### Why the existing SMS code cannot be reused as-is
`buildSmsFactoryEnvForAgency` "degrades to the shared origination pool", `isPhoneOptedOut` defaults to the shared `Default` opt-out list and is **fail-open**. Vehicle Connect needs **fail-closed**, a dedicated opt-out list, and no fallback sender. We reuse only the provider abstraction (`aws` / `mock`) via a new `sendVehicleConnectSms()` wrapper that:
1. Requires `VEHICLE_CONNECT_SMS_ENABLED`, a verified recipient, active SMS consent, and a non-empty `VEHICLE_CONNECT_SMS_ORIGINATION_IDENTITY` and `…_CONFIGURATION_SET` (otherwise returns `SENDER_NOT_CONFIGURED` and sends nothing).
2. Uses a dedicated opt-out list (e.g. `vehicle-connect-optout-{stage}`) so STOP to Pre-Arrival never opts a person out of Vehicle Connect or vice versa. Opt-out lookup failure ⇒ **do not send**.
3. Scopes IAM `sms-voice:SendTextMessage` to the Vehicle Connect identity and configuration set only (exact resource types to confirm).
4. Never falls back to any shared pool or account default.

### Configuration
```env
VEHICLE_CONNECT_SMS_ENABLED=false
VEHICLE_CONNECT_SMS_PROVIDER=mock                 # mock | simulator | aws
VEHICLE_CONNECT_SMS_ORIGINATION_IDENTITY=
VEHICLE_CONNECT_SMS_CAMPAIGN_ID=
VEHICLE_CONNECT_SMS_CONFIGURATION_SET=
VEHICLE_CONNECT_SMS_OPT_OUT_LIST=                 # dedicated list name
VEHICLE_CONNECT_AUTH_SMS_ORIGINATION_IDENTITY=    # separate, only if/when approved (phone verification)
```
Production values follow existing secrets/infra standards (Secrets Manager ARNs/SSM; never committed). `aws` provider is rejected at startup outside an approved stage.

### Consent
Explicit Vehicle Connect SMS opt-in (separate from Pre-Arrival), consent version + timestamp, verified mobile, privacy policy and terms disclosure, STOP/HELP handling (carrier-level plus webhook to mirror to the ledger), unsubscribe management in the portal, per-channel preferences, quiet-hour and frequency controls consistent with the approved campaign use case. Messages never contain incident details or encourage travel to the scene.

### Campaign (proposed for registration)
- **Name:** NexCort iQ Vehicle Connect — Public Safety Assistance Notifications
- **Description:** Vehicle Connect sends voluntary, incident-specific assistance requests to registered participants who have expressly opted in to receive notifications. Participants may choose to securely provide relevant vehicle camera footage to authorized public safety personnel. Participation is voluntary, and recipients are instructed to respond only when safely parked.
- **Sample:** "NexCort iQ Vehicle Connect: Emergency services are requesting voluntary camera assistance. Respond only when safely parked. Do not approach the emergency. View your secure request: [LINK]. Reply STOP to opt out."
(Open item for the founder: phone-number verification codes may need their own campaign use case or sender; see ADR-VC-001 "no SMS authentication without an approved auth sender".)

### Phase 1 (no real SMS)
SMS simulator and **development notification inbox** (simulation-only table with TTL, readable in the dev portal), mock participant notifications, simulated delivery status (delivered, failed, expired), STOP/HELP/opt-in/opt-out simulation, message rate limiting, duplicate prevention (idempotency per `(request, recipient, channel)`), request expiration, audit logging.

### Controls
Per-participant (default ≤3 requests/24 h, 1 per incident), per-agency hourly/monthly caps, platform cap, US-destination allow-list for OTP/notifications (SMS-pumping protection), cost dashboard.

## Consequences
Registration lead time is on the critical path only for real sends, not for Phase 1 development.
