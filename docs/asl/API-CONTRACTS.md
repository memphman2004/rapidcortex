# NexCort iQ Translate — ASL Internal API Contracts

All authenticated routes accept `/api/asl/*`, `/api/v1/asl/*`, and `/v1/asl/*` through Stack 2 HTTP API Gateway (`AslHttpFunction`, Cognito JWT authorizer) and Next.js BFF proxy `/api/asl/[...path]`.
Public caller routes and Sorenson webhooks run on `/api/public/asl/*` (`AslPublicFunction` and Next.js `/api/public/asl/[...path]`).

---

## 1. Authenticated Gateway Endpoints

| Method & Path | Permission / Helper | Purpose |
| --- | --- | --- |
| `POST /v1/asl/sessions` (`/api/asl/sessions`) | `asl.session.create` / `canStartAslSession` | Creates multi-tenant ASL session, validates consent requirement, issues single-session scoped caller portal token. |
| `GET /v1/asl/sessions` | `asl.session.view` | Lists active/historical ASL sessions scoped strictly to caller's `agencyId`. |
| `GET /v1/asl/sessions/:sessionId` | `asl.session.view` | Returns session status, separated `providerState` & `interpreterState`, and transcript segments. |
| `DELETE /v1/asl/sessions/:sessionId` | `asl.session.manage` | Terminates session cleanly, revokes public caller JWT (`tokenRevoked: true`), deletes ephemeral media references, records audit event. |
| `POST /v1/asl/sessions/:sessionId/consent` | `asl.session.create` | Records adult or minor/guardian consent (`AslConsentRecord`). |
| `POST /v1/asl/sessions/:sessionId/recognize` | `asl.session.create` | Runs SL2T ASL recognition via `SignSpeakProvider` (blocked if automated ASL disabled, emergency blocked, or active human VRI). |
| `POST /v1/asl/sessions/:sessionId/generate` | `asl.session.create` | Runs T2SL avatar generation via `SignSpeakProvider` (blocked on emergency contacts). |
| `POST /v1/asl/sessions/:sessionId/speech` | `asl.session.create` | Runs `asl_to_speech` (Sign-Speak + AWS Polly) or `speech_to_asl` (AWS Transcribe + Sign-Speak); blocks unapproved audio injection into call channels. |
| `POST /v1/asl/sessions/:sessionId/stream` | `asl.session.create` | Mediates WS/WebRTC stream setup through gateway without leaking vendor API keys. |
| `POST /v1/asl/sessions/:sessionId/interpreter` | `asl.interpreter.request` | Requests, cancels, or ends human VRI interpreter (`NOT_CONFIGURED` / `APPROVED_MANUAL_HANDOFF` / gated `EMBEDDED_API`). |
| `POST /v1/asl/sessions/:sessionId/escalate` | `asl.escalate` / `canEscalateAslToHuman` | Escalates active automated/text session to qualified human workflow while preserving session & accessible alternatives. |
| `POST /v1/asl/sessions/:sessionId/text` | `asl.session.view` | Appends accessible two-way text message (always available even during vendor outages). |
| `GET /v1/asl/sessions/:sessionId/transcript` | `asl.session.view` | Retrieves original & translated segments preserved separately with AI-generated indicators. |
| `GET /v1/asl/providers/status` | `asl.usage.view` | Returns Sign-Speak, Sorenson, and NexCort stub readiness, circuit-breaker state, and latency metrics. |
| `GET /v1/asl/usage?period=YYYY-MM` | `asl.usage.view` | Returns tenant usage totals (`translationMinutes`, `interpreterMinutes`, failures, `avgLatencyMs`); separates unverified charges (`null`) from reconciled invoices. |
| `GET / PUT /api/asl/admin/policy` | `asl.policy.manage` | Reads/updates fail-closed tenant ASL governance policy (`AslTenantPolicy`). |
| `GET / PUT /api/asl/admin/providers` | `asl.policy.manage` | Reads/updates Secrets Manager ARN references & Sorenson integration mode (`AslTenantProviderConfig`). |
| `GET / POST /api/asl/announcements` & `POST .../approve` | `asl.session.create` / `asl.announcements.approve` | Submits and validates/approves Campus/K-12/Venue/Transit ASL announcements before distribution. |

---

## 2. Public Caller & Webhook Endpoints

| Method & Path | Auth | Purpose |
| --- | --- | --- |
| `GET /api/public/asl/sessions/:token` | HS256 JWT (`scope: "asl_caller"`, bound to `agencyId + sessionId + jti`) | Returns sanitized caller view (never exposes internal incident details or agency secrets). |
| `POST /api/public/asl/sessions/:token` | HS256 JWT | Allows caller consent submission, accessible text fallback, or human interpreter request. |
| `POST /api/public/asl/webhooks/sorenson` | `X-Sorenson-Signature` HMAC SHA-256 + `X-Sorenson-Timestamp` + replay `eventId` lock | Processes verified Sorenson VRI lifecycle events cleanly. |
