# External Vendor & Governance Blockers Register

This document transparently tracks every external dependency, missing vendor specification, and governance gate separating current implementation (`MOCK TESTED` / `IMPLEMENTED — AWAITING LIVE CREDENTIALS`) from live production activation.

---

## 1. Sorenson Communications — Qualified Human VRI (`BLOCKED BY VENDOR`)

| Blocker | Impact | Required Resolution |
| --- | --- | --- |
| Official Sorenson Enterprise VRI API documentation (REST endpoints, auth/OAuth flow, session creation/termination contracts) | `SorensonVriProvider` operates in `NOT_CONFIGURED` or `APPROVED_MANUAL_HANDOFF` mode; `EMBEDDED_API` fails closed. | Obtain technical API docs, sandbox credentials, and webhook payload schemas under Sorenson enterprise agreement. |
| Sorenson WebRTC / 3-party video SDK & webhook HMAC signing specification | Live 3-party interpreter video joining inside NexCort iQ cannot be contract-tested. | Execute live sandbox contract tests and set `sorensonDocsApproved = true` + `sorensonContractTestsPassed = true`. |
| Agency-owned / NexCort commercial interpreting agreement & SLAs | Human VRI minutes cannot be billed or reconciled automatically. | Finalize enterprise contract and billing reconciliation export format. |

---

## 2. Sign-Speak — Automated ASL (`IMPLEMENTED — AWAITING LIVE CREDENTIALS`)

| Blocker | Impact | Required Resolution |
| --- | --- | --- |
| Live Sign-Speak API key(s) (`Authorization: Bearer` v1 vs `X-api-key` legacy) in AWS Secrets Manager | All current tests verify exact contract shapes against mock HTTP transport (`SIGN_SPEAK_MOCK` / `ASL_MOCK`). | Provision account keys in Secrets Manager (`ASL_SIGN_SPEAK_V1_SECRET_ARN` / `ASL_SIGN_SPEAK_LEGACY_SECRET_ARN`) and confirm which API generation the account is entitled to use. |
| Sign-Speak streaming WebSocket (`/stream-recognize-sign`) & WebRTC (`/webrtc-socket`) signaling verification | Live streaming client handshake currently routes through gateway-mediated scaffolding. | Verify streaming endpoint access, ephemeral token support (if any), and bandwidth/frame requirements against live account. |
| Model entitlements & batch retention guarantees | `slr-4-md` vs `MODEL_A`/`MODEL_B` and zero-retention contractual confirmation. | Confirm zero-retention / no-model-training contractual addendum with Sign-Speak. |

---

## 3. Legal, Security & Accessibility Approvals (`BLOCKED BY LEGAL OR SECURITY APPROVAL`)

| Gate | Status | Scope Blocked |
| --- | --- | --- |
| Legal effective-communication & automated non-emergency ASL review | Pending | Enabling `automatedAslEnabled: true` & `automatedApprovalStatus: "APPROVED"` for any production tenant. |
| Emergency automated ASL & emergency avatar prohibition review | Intentionally disabled (`false`) | `automatedEmergencyAslEnabled` and `emergencyAvatarEnabled` remain permanently disabled. |
| Vendor security & privacy addenda (BAA / DPA / CJIS Security Addendum where applicable) | Pending | Transmitting real caller video or regulated records to Sign-Speak or Sorenson in production. |
| Fluent Deaf ASL user & qualified interpreter accuracy evaluation | Pending | Independent evaluation of semantic accuracy, critical terminology errors, latency, signer variability, and escalation effectiveness before production launch. |
| WCAG 2.2 AA manual assistive-technology QA (VoiceOver / NVDA / keyboard-only) | Automated ARIA checks passed; manual screen-reader session pending | Manual sign-off on live staging deployment with Deaf testers and dispatch operators. |
