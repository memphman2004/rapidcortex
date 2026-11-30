# ADR-VC-008 — Participant messaging: registration options (INVESTIGATION; nothing registered)

**Status:** Investigation for approval. Real participant messaging stays **disabled**. Nothing has been registered, purchased, or sent.
**Relates to:** ADR-VC-006 (dedicated sender), D5/D6 in ADR-VC-007.

## Problem
Vehicle Connect needs to reach consenting participants with (a) account verification and OTP, (b) account recovery, and (c) agency assistance requests. The existing Pre-Arrival number (+13198358230) and its 10DLC campaign are owned by another product and **must not be used or altered**. Per the directive, AWS does not permit emergency-alert use cases on 10DLC. Assistance requests are time-sensitive and public-safety-adjacent, so the use case must be described accurately; mislabeling it to fit a registration path is not acceptable.

## Principles
1. Vehicle Connect is **never the sole means of emergency communication**. Every request carries a non-emergency notice; 911/CAD remain primary.
2. Provider-independent interface (`NotificationProvider`, `VcSenderConfig`): channel, purpose and sender are configuration; the sender for one purpose is never reused for another and there is no fallback sender.
3. Fail closed: no approved registration → no send (`SENDER_UNAVAILABLE`).

## Options

| Option | Fit | Considerations / dependencies |
|---|---|---|
| **PWA web push** | Strong for assistance requests once the portal is installed and the participant opts in | No carrier registration. iOS supports web push only for installed home-screen PWAs; delivery is best-effort and non-guaranteed. Needs VAPID keys (Secrets Manager) and a subscription table. |
| **Email (SES)** | Strong for verification, recovery, and non-urgent requests | SES sending identity/domain verification for `nexcortiq.us`; bounce/complaint handling; not suitable alone for urgent requests. |
| **Toll-free number (verified)** | Plausible for OTP/verification; assistance requests only if the carrier/provider accepts the description | Toll-free verification requires a precise use case, opt-in evidence and sample messages. Acceptance for public-safety-adjacent content is **not assured**; confirm with AWS End User Messaging support in writing before registering. |
| **10DLC** | **Not for emergency alerts.** May be viable for a clearly separate account-verification/OTP campaign | Would need its own brand/campaign distinct from Pre-Arrival. Does not solve assistance requests. |
| **Short code** | Highest throughput and carrier scrutiny; suitable if SMS becomes primary | Carrier approval takes weeks; leasing is a significant recurring cost (verify current pricing). Use-case review applies. |
| **Other SMS providers** | Possible | Each applies its own emergency/alert policy; adds a vendor, DPA and secrets. Same interface keeps this swappable. |

## Recommendation
1. Phase 1: PWA push + email behind the interface; SMS provider mock only.
2. Obtain **written** confirmation from AWS End User Messaging support (and, if relevant, another provider) on whether a toll-free or short-code registration can lawfully carry opt-in, participant-initiated assistance requests.
3. Register a **separate** verification sender (OTP only) so assistance requests and verification never share an identity.
4. Treat "mobile verification" as optional and separately configurable; email-verified accounts can participate without a phone where the agency workflow allows non-SMS channels.

## Registration dependencies (founder-owned)
Legal entity and brand details; opt-in flow screenshots and consent text (`textVersion`); sample message templates (`renderAssistanceRequestText`, `VC_HELP_REPLY`, `VC_STOP_REPLY`); privacy policy and terms URLs on `connect.nexcortiq.us`; AWS End User Messaging origination identity and opt-out list dedicated to Vehicle Connect; carrier/provider written acceptance of the use case; G-SMS verification (STOP/HELP, fail-closed tests) before enabling `VEHICLE_CONNECT_SMS_ENABLED`.

## Forbidden
Using +13198358230, the Pre-Arrival campaign, shared opt-out lists, CAD messaging, or any sender not configured here (`VC_FORBIDDEN_SENDER_IDENTITIES`; IAM boundary denies messaging APIs for all Vehicle Connect roles in Phase 1).
