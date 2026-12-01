# NexCort iQ Translate — ASL Architecture

**Feature Name:** NexCort iQ Translate — ASL
**Corporate Branding:** NexCort iQ — *Intelligence at the Speed of Response*
**AWS Account Boundary:** `158961537080` (`nexcortiq-prod`) — strictly isolated from `nexcortiq-cad` (`621957412915`).

---

## 1. Design Principles

1. **Single Centralized ASL Gateway:** Every product surface (PSAP/CAD, iQ Vision, Ivorie/NexCort Connect, Field Web/iOS/Android, Campus, K-12, Venue, Transit, Hospital) calls one centralized Lambda-backed gateway (`AslGatewayService` behind `AslHttpFunction` and `AslPublicFunction` on Stack 2 `HttpApi`). Zero per-app ASL backends exist.
2. **Strict Separation of Provider Roles:**
   - `AutomatedAslTranslationProvider` (`SignSpeakProvider`, future `NexCortAslProviderStub`) handles SL2T, T2SL, avatar rendering, confidence scoring, timestamps, and speech pipelines.
   - `HumanVriInterpretationProvider` (`SorensonVriProvider`, non-prod `MockSorensonVriProvider`) handles qualified human interpreter requests, invitations, session connection status, escalation, cancellation, and reconciliation.
3. **Fail-Closed Legal & Operational Governance:**
   - Default policy (`createFailClosedAslPolicy`): `aslEnabled: false`, `automatedAslEnabled: false`, `automatedEmergencyAslEnabled: false`, `emergencyAvatarEnabled: false`, `humanVriEnabled: false`, `modelTrainingDataSharingEnabled: false`, `allowSpeechPlaybackInjectionIntoCallAudio: false`.
   - Emergency dispatch and live calls are **never blocked** waiting for ASL translation or interpreter connection (`DEFAULT_ACCESSIBILITY_ALTERNATIVES` always returned on outage/disabled states).
   - Active or pending human VRI sessions are **never silently downgraded** to automated AI translation (`NO_DOWNGRADE_TO_AI`).
4. **Strict Credential & Media Hygiene:**
   - Persistent vendor keys remain exclusively in AWS Secrets Manager (`SIGN_SPEAK_V1_SECRET_ARN`, `SIGN_SPEAK_LEGACY_SECRET_ARN`, `SORENSON_VRI_SECRET_ARN`, `SORENSON_WEBHOOK_SECRET_ARN`, `ASL_PUBLIC_TOKEN_SECRET_ARN`).
   - Ephemeral S3 bucket (`AslMediaBucket`) uses AES-256 server-side encryption (`SSEAlgorithm: AES256`), HTTPS/TLS transport, public access block (`BlockPublicAcls`/`BlockPublicPolicy`/`IgnorePublicAcls`/`RestrictPublicBuckets`), and 24-hour lifecycle expiration (`asl-ephemeral/`); references are cleaned up on session termination.

---

## 2. System Topology

```
[Web BFF / Mobile iOS & Android / Public Caller Portal (/asl/caller/:token)]
          │ (Cognito JWT / Limited-Scope Session HS256 JWT)
          ▼
[API Gateway v2 (Stack 2 HttpApi: /api/asl/*, /v1/asl/*, /api/public/asl/*)]
          │
          ▼
[AslHttpFunction / AslPublicFunction] ──▶ [AuthorizationService + shared ASL authz + agencyId scope]
          │
          ▼
[AslGatewayService]
   ├── AslSlidingWindowRateLimiter (per-tenant request protection)
   ├── AslCircuitBreakerRegistry (CLOSED / OPEN / HALF_OPEN health + latency tracking)
   ├── AslPolicy & Consent Guard (emergency block, K-12 minor consent, audio injection lock)
   ├── AslStore (DynamoDB: pk = AGENCY#{agencyId}, GSI1 = SESSION_ID#{sessionId})
   ├── AuditRepository (18 ASL_* event types via packages/security)
   ├── Speech Bridge (AWS Polly & AWS Transcribe reuse; explicit AI-speech disclaimers)
   ├── SignSpeakProvider (v1 Bearer vs Legacy X-api-key + WS/WebRTC mediation)
   ├── SorensonVriProvider (NOT_CONFIGURED | APPROVED_MANUAL_HANDOFF | gated EMBEDDED_API)
   └── NexCortAslProviderStub (reserved future AWS inference extension point)
```

---

## 3. Session Lifecycle State Machine

Canonical states implemented in `packages/shared/src/asl/types.ts`:

```
CREATED ─▶ AWAITING_AUTHORIZATION ─┬─▶ CONNECTING ─▶ ACTIVE ─┬─▶ COMPLETED
        └─▶ AWAITING_CONSENT ──────┘                         ├─▶ AWAITING_INTERPRETER ─▶ ESCALATING
                                                             ├─▶ RECONNECTING / DEGRADED
                                                             ├─▶ CANCELLED / FAILED / EXPIRED
```

Separate connection state machines are maintained independently for:
- `providerState`: `DISCONNECTED | CONNECTING | CONNECTED | DEGRADED | RECONNECTING | FAILED`
- `interpreterState`: `NOT_REQUESTED | REQUESTED | AWAITING_ACCEPTANCE | CONNECTING | CONNECTED | RECONNECTING | MANUAL_HANDOFF | UNAVAILABLE | ENDED`

---

## 4. Speech Pipelines

1. **ASL video → English text:** Sign-Speak (`v1/sign/translations` or `/recognize-sign`).
2. **ASL video → English text → synthesized English speech:** Sign-Speak recognition → AWS Polly (`synthesizeEnglishSpeechViaAwsPolly`) or Sign-Speak `/produce-speech`, flagged with `synthesizedAudioGenerated: true` and explicit AI speech notice; audio injection into emergency call channels remains fail-closed (`AUDIO_INJECTION_BLOCKED`).
3. **English text → ASL avatar:** Sign-Speak `/produce-sign` (or batch `GET /produce-sign/:id`), returning short-lived media URLs without duplicate storage.
4. **English speech → English text → ASL avatar:** AWS Transcribe (`transcribeEnglishSpeechViaAwsTranscribe`) or Sign-Speak `/recognize-speech` → Sign-Speak `/produce-sign`.

---

## 5. Product Surface Integrations

| Surface | Component / Route | Key Safeguards |
| --- | --- | --- |
| **PSAP & CAD** | `InterpreterPanel.tsx`, `/[jurisdiction]/translate/asl` | Never auto-populates CAD incident facts from unverified AI ASL translations. |
| **iQ Vision** | `RapidVisionPanel.tsx` (`ASL` tab) | Only enabled during authorized active live video sessions; zero background surveillance. |
| **Ivorie / NexCort Connect** | `call-assist-session-detail.tsx`, `call-assist-handoff-panel.tsx`, `/app/call-assist/translate` | User confirmation required before consequential service requests; human interpretation always accessible. |
| **Field (Web, iOS, Android)** | `responder-incident-dashboard.tsx`, `TranslateRootView.swift`, `TranslateScreen.tsx` + `AslFieldCard.tsx` | Assistive-only disclaimer; never represented as verified testimony or legal evidence. |
| **Campus, K-12, Venue, Transit, Hospital** | `TranslateHomeClient.tsx` + `AslAnnouncementsPanel.tsx` | K-12 enforces minor/guardian consent; announcements require admin/supervisor validation before distribution. |
| **Admin / RC Admin Governance** | `/rc-admin/asl`, `/[jurisdiction]/admin/asl`, `AslAdminConsole.tsx` | Secret ARNs only (no plaintext credentials); estimated vs actual vendor charges separated. |
| **Public Caller Portal** | `/asl/caller/[token]`, `AslCallerPortal.tsx` | Single-session scoped HS256 JWT; consent screen; human interpreter request; accessible text fallback. |
