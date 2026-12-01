# Sign-Speak Integration Specification

**Vendor:** Sign-Speak (`https://www.sign-speak.com/`)
**Role in NexCort iQ:** Automated ASL Translation (`AutomatedAslTranslationProvider`)
**Adapter File:** `apps/api/src/asl/providers/sign-speak-provider.ts`
**Contract Schemas:** `packages/shared/src/asl/sign-speak-contracts.ts`

---

## 1. Strict Dual API-Generation Separation

Sign-Speak publicly documents two distinct API conventions that **must not** share credentials, auth headers, or request payloads:

### Generation A — Public v1 Bearer API (`v1_bearer`)
- **Endpoint:** `POST https://api.sign-speak.com/v1/sign/translations`
- **Authentication:** `Authorization: Bearer <token>` resolved from Secrets Manager ARN `SIGN_SPEAK_V1_SECRET_ARN` (or per-tenant `signSpeakV1SecretArn`)
- **Zod Schema:** `signSpeakV1TranslationRequestSchema`
  - `model`: `"slr-4-md"` (or tenant-configured entitlement)
  - `input.url` or base64 source
  - `sign_language`: `"ase"`
  - `language`: `"en"`

### Generation B — Legacy X-API-Key API (`legacy_x_api_key`)
- **Endpoints:**
  - `POST /recognize-sign` (`request_class: "BLOCKING" | "BATCH"`)
  - `POST /produce-sign` & `GET /produce-sign/:id` & `DELETE /produce-sign/:id`
  - `POST /recognize-speech`
  - `POST /produce-speech`
- **Authentication:** `X-api-key: <key>` resolved from Secrets Manager ARN `SIGN_SPEAK_LEGACY_SECRET_ARN` (or per-tenant `signSpeakLegacySecretArn`)

The tenant provider record (`AslTenantProviderConfig`) tracks `signSpeakApiGeneration` and separate Secret ARNs (`signSpeakV1SecretArn` vs `signSpeakLegacySecretArn`).

---

## 2. Streaming (WebSocket & WebRTC) Mediation

- Official Sign-Speak references describe `/stream-recognize-sign` (WebSocket) and `/webrtc-socket` (WebRTC signaling).
- Because NexCort iQ **never exposes persistent vendor API keys in browser bundles or native mobile apps**, `SignSpeakProvider.mediateStream()` prepares **gateway-mediated session handles** and fails closed when Sign-Speak credentials/entitlements are not verified (`VENDOR_NOT_VERIFIED`) rather than fabricating direct client-side vendor tokens.
- Direct vendor media connections will only be enabled if/when Sign-Speak issues scoped, short-lived, single-session ephemeral client tokens verified in staging contract tests.

---

## 3. Confidence Normalization & Low-Confidence Escalation

- Sign-Speak may return confidence as natural-log probability (`<= 0`, e.g., `-0.22`), `0..1` probability, or `0..100` percentage.
- `normalizeSignSpeakConfidence()` converts all inputs onto `[0, 1]`.
- `assessEmergencyEscalationRequired()` triggers a human review / Sorenson VRI escalation recommendation whenever:
  - `confidence < policy.minConfidenceThreshold` (default `0.65`), OR
  - Urgent / life-safety keywords appear in translated English text.

---

## 4. Verification Status & Entitlement Checklist

| Capability | Status | Notes |
| --- | --- | --- |
| v1 Bearer `POST /v1/sign/translations` adapter & Zod schema | `MOCK TESTED` / `IMPLEMENTED — AWAITING LIVE CREDENTIALS` | Verified against mock HTTP transport (`providers.test.ts`); requires live Sign-Speak account Bearer token. |
| Legacy `X-api-key` (`/recognize-sign`, `/produce-sign`, batch GET/DELETE, `/recognize-speech`, `/produce-speech`) | `MOCK TESTED` / `IMPLEMENTED — AWAITING LIVE CREDENTIALS` | Verified against mock HTTP transport (`providers.test.ts`); requires verified Sign-Speak account entitlements. |
| Live WebRTC / WebSocket stream (`/webrtc-socket`, `/stream-recognize-sign`) | `IMPLEMENTED — AWAITING LIVE CREDENTIALS` | Gateway-mediated architecture ready; requires Sign-Speak developer portal signaling handshake verification. |
| Model training data sharing | Disabled (`false`) | Contractually prohibited unless explicitly authorized via separate signed legal agreement. |
