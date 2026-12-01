# Sorenson VRI Integration Specification

**Vendor:** Sorenson Communications (`https://sorenson.com/enterprise/video-remote-interpreting-vri/`)
**Role in NexCort iQ:** Qualified Human ASL Interpretation (`HumanVriInterpretationProvider`)
**Adapter File:** `apps/api/src/asl/providers/sorenson-vri-provider.ts`

---

## 1. Strict Anti-Fabrication Policy

Public Sorenson Express / Enterprise VRI pages do **not** publish developer REST endpoints, OAuth flows, WebRTC signaling protocols, or webhook payload schemas.
In strict accordance with engineering governance:
- Zero Sorenson endpoints, token formats, or response payloads have been invented or hardcoded.
- `SorensonVriProvider` implements all 8 conceptual enterprise operations behind strict mode gating:
  1. `checkConfiguration`
  2. `requestInterpreter`
  3. `getSessionStatus`
  4. `connectInterpreter`
  5. `cancelInterpreterRequest`
  6. `endInterpretationSession`
  7. `processWebhook` (HMAC SHA-256 + timestamp skew + DynamoDB replay dedup)
  8. `getUsageInformation`

---

## 2. Supported Integration Modes

| Mode | Behavior | Governance Gate |
| --- | --- | --- |
| `NOT_CONFIGURED` | Default for all tenants. Returns `blocked/unconfigured` provider status while preserving active caller sessions and accessible text/711/local alternatives. | Fail-closed default |
| `APPROVED_MANUAL_HANDOFF` | Returns only an admin-configured, verified `https://*.sorenson.com/...` URL (`sorensonApprovedHandoffUrl`). Rejects any non-Sorenson URL (`INVALID_HANDOFF_URL`). **Never** automatically transmits caller video, transcript, or incident PII. | Requires contracted & enabled `humanVriEnabled: true` |
| `EMBEDDED_API` | Blocked fail-closed (`VENDOR_NOT_VERIFIED`) unless **both** `sorensonDocsApproved === true` and `sorensonContractTestsPassed === true` and `sorensonSecretArn` is configured in AWS Secrets Manager. | Blocked until Sorenson enterprise onboarding completes |

---

## 3. Isolated Mock Provider

- `MockSorensonVriProvider` (`apps/api/src/asl/providers/sorenson-vri-provider.ts`) exercises full request -> await -> connect -> cancel -> end flows for development & CI tests.
- `pickSorensonProvider()` in `apps/api/src/asl/gateway.ts` **explicitly prohibits** `MockSorensonVriProvider` whenever `env.deploymentStage === "prod"` or `sorensonMode === "EMBEDDED_API"`.
- Mock responses carry `isMock: true` and are never represented as live human interpreter connections.

---

## 4. Webhook Replay & Signature Security

- `POST /api/public/asl/webhooks/sorenson` requires `X-Sorenson-Signature` (`sha256=<hex>`) and `X-Sorenson-Timestamp` (epoch seconds).
- Rejects clock skew > 300 seconds and invalid timing-safe HMAC verification against `sorensonWebhookSecretArn`.
- Records processed `eventId` atomically via DynamoDB conditional `attribute_not_exists(pk)` (`recordWebhookReplayIfNew`) to prevent replay attacks (`WEBHOOK_REPLAY`).
