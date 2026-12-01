# NexCort iQ Translate — ASL: Repository Integration Assessment

**Official Feature Name:** NexCort iQ Translate — ASL  
**Brand:** NexCort iQ · *Intelligence at the Speed of Response*  
**Assessment Date:** November 30, 2026  
**Workspace Audited:** `/Volumes/Mac Mini/Coding Projects/Rapid Cortex` (primary) and `/Volumes/Mac Mini/Coding Projects/NexCort iQ CAD` (read-only boundary check)

---

## 1. Executive Summary

NexCort iQ already operates an AWS-backed real-time spoken translation product (`RC Translate`), a multi-provider legacy multilingual voice stack, a KVS/WebRTC live video infrastructure (`iQ Vision` and `LiveVideoPanel`), non-emergency call automation (`Ivorie` / `NexCort Connect`), and cross-vertical consoles (`PSAP`, `Campus`, `K-12`, `Venue`, `Transit`, `Hospital`, `Field Web`, `iOS`, `Android`, `macOS`/`Windows` wrappers).

However, **American Sign Language (ASL) translation and qualified human video remote interpreting (VRI) do not currently exist end-to-end**:
- `apps/web/components/dispatch/InterpreterPanel.tsx` displays an `"asl"` option and `"ASL video interpreter"` button, which posts to `POST /api/features/interpreter`. In `apps/api/src/feature-suite/command-call-enhancement.ts`, `requestInterpreter()` only writes a DynamoDB status record (`pending`) and an audit log — **no VRI provider, Sign-Speak adapter, video session, WebRTC signaling, or human escalation workflow exists behind it**.
- `apps/web/app/[jurisdiction]/(dispatch)/translation/page.tsx` is currently an empty placeholder (`JurisdictionWorkspacePlaceholder`).
- Sign-Speak credentials (`SIGN_SPEAK_*`), Sorenson VRI credentials/API documentation, and ASL gateway tables/policies do not exist in `.env.example`, `scripts/env-api-*.example.sh`, or SAM templates.
- `NexCort iQ CAD` (`/Volumes/Mac Mini/Coding Projects/NexCort iQ CAD`, AWS account `621957412915`) has **zero** ASL, Sign-Speak, or Sorenson code and stays strictly isolated across account boundaries.

---

## 2. AWS Account Boundaries & Deployment Environment

| Repository / Project | Local Path | AWS Account | Region | Database | Integration Direction | Mutation Policy |
|---|---|---|---|---|---|---|
| **NexCort iQ Core Platform** | `/Volumes/Mac Mini/Coding Projects/Rapid Cortex` | `158961537080` (`nexcortiq-prod`, Org `o-ethiwbmo4n`) | `us-east-1` | DynamoDB + S3 + Secrets Manager | Exposes AI/Translate/EventBridge inbound | Read/write in dev; **do not deploy to live prod (`dev` stage) without explicit approval** |
| **NexCort iQ CAD** | `/Volumes/Mac Mini/Coding Projects/NexCort iQ CAD` | `621957412915` (`Nex iQ CAD`, member account) | `us-east-1` | Aurora PostgreSQL | Consumes AI Private API & Cognito JWT trust only | **STRICT READ-ONLY — DO NOT MODIFY OR CONSOLIDATE** |

### Deployment & SAM Constraints Discovered
- **Production stage naming trap:** `DeploymentStage=dev` in account `158961537080` serves `app.rapidcortex.us` (live production). Engineering tests use `staging` (`app-staging.rapidcortex.us`).
- **SAM Template Size Limits:** Nested SAM templates must remain `< 200 KB` on disk (`scripts/infra-template-size-check.sh`):
  - `stack-data-layer.yaml`: ~189 KB (near ceiling — dedicated tables/buckets for new modules use domain nested stacks like `stack-app-sam-translate.yaml` / `stack-app-sam-6.yaml`).
  - `stack-app-sam-2.yaml`: ~114 KB (`HttpApiId` owner for Stack 2).
  - `stack-app-sam-translate.yaml`: ~18 KB (hosts `TranslateHttpFunction`, `TranslateWsFunction`, `TranslateWebSocketApi`, `TranslateSessionsTable`, `TranslateSegmentsTable`, `TranslateConnectionsTable`, `TranslateAudioBucket`).
  - `stack-app-sam-features.yaml`: ~55 KB.
- **IAM Managed Policy Limits:** `scripts/check-iam-managed-policy-sizes.py --headroom 512` enforces `<= 5,632` bytes per policy; `scripts/check-iam-novalue-resources.py` forbids `AWS::NoValue` inside IAM `Resource:` or `Action:` arrays.
- **API Workspace Packaging:** `apps/api/package.json` imports `rapid-cortex-shared`, `rapid-cortex-security`, and `rapid-cortex-integrations` from `apps/api/vendor-packs/*.tgz`, requiring `bash scripts/refresh-api-vendor-packs.sh` whenever workspace exports change.

---

## 3. Existing Codebase Inventory & Reuse Matrix

| Domain / Service | Existing Paths Audited | Current Capability | Reuse Strategy for ASL | Required Modifications |
|---|---|---|---|---|
| **Shared Types & Validation** | `packages/shared/src/translate/*`, `packages/shared/src/billing/addon-catalog.ts`, `packages/shared/src/index.ts` | Zod schemas, vertical context schemas (`law_enforcement`, `venue`, `campus`, `hospital`), role authz helpers, billing SKUs | Reuse vertical abstractions, `UserContext`, `TRANSLATE_VERTICALS`, Zod validation patterns | Add `packages/shared/src/asl/*` (state machine, fail-closed policy, Sign-Speak v1 & legacy contracts, internal API schemas, billing add-ons) |
| **RBAC & Audit Security** | `packages/security/src/permissions.ts`, `role-access-matrix-v2.ts`, `authorization-service.ts`, `audit-schema.ts`, `apps/api/src/repositories/auditRepository.ts` | 28-role canonical RBAC matrix (`AuthorizationService.canPerform`), `AuditRepository` immutable agency-scoped logs | Reuse `AuthorizationService`, `getUserContext`, `isUserAccountActive`, `AuditRepository` | Add `asl.*` permissions across PSAP/Campus/Venue/Transit/Hospital/Call-Assist/RC Admin roles and `ASL_*` audit event types |
| **RC Translate Backend** | `apps/api/src/handlers/translate/{http,ws}.ts`, `apps/api/src/translate/{pipeline,store,summary,ws-token,writeback}.ts`, `infra/nested/stack-app-sam-translate.yaml` | Spoken audio STT (AWS Transcribe Streaming) -> AWS Translate -> AWS Polly -> S3 presigned MP3 -> Bedrock summary | Reuse AWS Transcribe + Polly patterns, HS256 token pattern (`runtimeSecrets.ts`), `AuditRepository`, S3 short-lived presigned access | Keep `stack-app-sam-translate.yaml` untouched for backward compatibility; build dedicated **Centralized ASL Gateway** + `stack-app-sam-asl.yaml` wired to Stack 2 `HttpApiId` |
| **Legacy Multilingual Voice** | `apps/api/src/voice/*`, `apps/api/src/handlers/translateLanguageSession.ts` | Multi-provider STT/TTS chain (`aws`, `azure`, `google`, `openai`, `mock`) | Reference error/timeout patterns only; avoid duplicating voice pipelines | Reuse AWS Polly/Transcribe directly in `AslSpeechPipeline` |
| **Secrets & Env Config** | `apps/api/src/lib/runtimeSecrets.ts`, `apps/api/src/lib/env.ts`, `apps/web/lib/runtime-flags.ts` | 5-min Secrets Manager cache (`resolvePlainOrSecretArn`), `featureEnabled()`, `NEXT_PUBLIC_ENABLE_*` flags | Reuse `resolvePlainOrSecretArn` so vendor keys never enter bundles/logs | Add ASL Secrets Manager ARN getters & fail-closed default `false` flags (`ENABLE_ASL_TRANSLATION`, `NEXT_PUBLIC_ENABLE_ASL_TRANSLATION`) |
| **Web BFF Proxy & Routing** | `apps/web/lib/comms-api-path.ts`, `apps/web/lib/server/auth-upstream-proxy.ts`, `apps/web/middleware.ts`, `apps/web/lib/reserved-public-route-segments.ts` | Stack-aware proxy (`STACK2_PATH_TESTS` -> `API_UPSTREAM_BASE_2`), Edge middleware jurisdiction slug detection | Route `/api/asl/*` and `/api/public/asl/*` through Stack 2 BFF | Add BFF handlers `/api/asl/[...path]`, `/api/public/asl/[...path]`; reserve `"asl"` in `reserved-public-route-segments.ts` |
| **PSAP & CAD Console** | `apps/web/components/dispatch/InterpreterPanel.tsx`, `dispatcher-incident-panel-grid.tsx`, `CallerTranslationSection.tsx`, `apps/web/app/[jurisdiction]/(dispatch)/translation/page.tsx` | Spoken caller translation bar; disconnected `InterpreterPanel` stub | Upgrade `InterpreterPanel` to launch/monitor real ASL Gateway sessions; build `/[jurisdiction]/translation` & `/translate/asl` | Add `AslDispatchPanel` with strict CAD non-auto-population lock, human escalation, caller link generator |
| **iQ Vision & KVS WebRTC** | `apps/api/src/handlers/rapid-vision/{http,consent,vision-viewer-token}.ts`, `apps/web/components/rapid-vision/RapidVisionPanel.tsx`, `apps/web/components/live-video/kvs-webrtc-clients.ts` | Live video sessions, owner consent workflow, KVS STS viewer tokens | Reuse consent-first philosophy and WebRTC UI conventions | Add opt-in ASL session launcher inside authorized `RapidVisionPanel` live sessions (no facility background surveillance) |
| **Ivorie / NexCort Connect** | `apps/api/src/handlers/call-assist/http.ts`, `apps/web/components/call-assist/{call-assist-handoff-panel,call-assist-workspace}.tsx`, `apps/web/app/app/call-assist/translate/page.tsx`, `apps/web/app/call-assist/report/[token]/self-service-complete-form.tsx` | Non-emergency AI intake, TTY flag, warm transfer (`TRANSFER_911` immutable), self-service forms | Reuse non-emergency workflow, confirmation gate, `TRANSFER_911` safety | Mount ASL accessibility launcher in Call Assist translate/workspace & self-service confirmation UX |
| **Field Web, iOS, Android, Desktop** | `apps/web/components/responder/responder-incident-dashboard.tsx`, `apps/ios-mobile/RapidCortexField/{TranslateRootView,RCAPIClient+Translate}.swift`, `apps/android-mobile/src/{screens/translate/TranslateScreen,services/api/translate}.ts`, `apps/desktop-{macos,windows}` | Web responder view, native Swift & Expo RN Translate apps, WKWebView/WebView2 desktop shells | Reuse auth token clients (`RCAPIClient`, Expo `api/client`), Translate navigation & dark UI themes | Add Responder Web ASL panel, iOS `AslSessionView` + `RCAPIClient+Asl.swift`, Android `AslService` + UI; Desktop wrappers inherit Web UI automatically |
| **Campus, K-12, Venue, Transit, Hospital** | `apps/web/app/app/campus/[campusCode]/translate`, `venue/[venueCode]/translate`, `transit/[transitCode]/translate`, `hospital-staff/translate`, `apps/web/components/{campus,venue}` | Per-vertical Translate entry points and phrase packs | Reuse vertical theme & routing | Embed ASL Workspace + K-12 minor consent gate + Approved ASL Announcement workflow |
| **Admin, Usage & Billing** | `apps/api/src/repositories/usageMeterRepository.ts`, `apps/api/src/handlers/admin/tenantAddonsHttp.ts`, `apps/web/app/rc-admin/{integrations,usage,billing,add-ons}`, `apps/web/app/[jurisdiction]/(dispatch)/admin/integrations` | Monthly usage meter table, add-on catalog, integration status cards | Reuse `UsageMeterRepository`, `Admin` role gates (`rcsuperadmin`, `rcadmin`, `rcitadmin`, `agencyadmin`, `agencyit`) | Add ASL Admin Console (`/rc-admin/asl` & `/[jurisdiction]/admin/asl`), provider health, secret ARN refs, estimated vs reconciled billing separation |

---

## 4. External Vendor Verification Summary

### 4.1 Sign-Speak (Automated ASL)
Verified directly from official Sign-Speak public developer docs (`https://app.theneo.io/sign-speak/sign-speak-api`, `https://app.theneo.io/sign-speak/sign-speak-webrtc`) and official SDK source (`Sign-Speak-Development/sign-speak-react-sdk`):
- **Two distinct API generations exist (must NOT share schemas or credentials):**
  1. **v1 REST (`Authorization: Bearer <API_KEY>`):** `POST https://api.sign-speak.com/v1/sign/translations` with `{ model: "slr-4-md", input: { url }, sign_language: "ase", language: "en" }`.
  2. **SDK / `X-api-key` REST (`https://api.sign-speak.com`):**
     - `POST /recognize-sign`, `GET /recognize-sign/{batch_id}`
     - `POST /produce-sign`, `GET /produce-sign/{id}`, `DELETE /produce-sign/{id}`
     - `POST /recognize-speech`, `POST /produce-speech`
     - `POST /gen-media`, `POST /feedback/{feedbackId}`
- **Streaming WebSocket:** `wss://api.sign-speak.com/stream-recognize-sign` (initial JSON `{ api_key, model, single_recognition_mode, slice_length }`, binary video chunks, `"DONE"`/`"NEXT"`, `"OUT_OF_QUOTA"` handling).
- **WebRTC:** `wss://api.sign-speak.com/webrtc-socket` (`OFFER`/`ANSWER`/`CANDIDATE`/`START_ROOM` + `"chat"` DataChannel) and `POST https://api.sign-speak.com/create-daily-room`.
- **Security Implication:** Because direct browser WebSocket/WebRTC handshakes pass `api_key`, NexCort iQ **must never expose `ROOT` or `PRIVATE` Sign-Speak keys in client bundles**. Gateway sessions either mediate inference server-side or enforce short-lived single-session gateway credentials.

### 4.2 Sorenson (Qualified Human VRI)
Verified from `https://sorenson.com/enterprise/sorenson-express/` and `https://sorenson.com/enterprise/video-remote-interpreting-vri/`:
- Public pages provide enterprise onboarding (`bdr@sorenson.com`, `1-800-659-4783`), Zoom/Teams/app/QR VRI product overview, and VRS vs VRI regulatory distinction.
- **No public VRI developer API specification, SDK, OAuth flow, webhook payload, or session creation schema is published.**
- Therefore, `SorensonVRIProvider` must implement `NOT_CONFIGURED`, `APPROVED_MANUAL_HANDOFF`, and a fail-closed `EMBEDDED_API` interface + mock harness until vendor credentials and technical docs are executed.

---

## 5. Missing Dependencies & Blockers Identified

1. **Sign-Speak Live Credentials & Entitlement Verification:** No `SIGN_SPEAK_*` Secrets Manager secrets or API keys exist in the repo/account config. Live endpoint behavior for `/v1/sign/translations` GET polling and `PRIVATE` -> `PUBLIC` key minting requires an active Sign-Speak developer/enterprise key.
2. **Sorenson Enterprise Onboarding & API Docs:** No Sorenson VRI API endpoints, auth protocol, session join tokens, or webhook signing specifications are publicly available or present in the repo.
3. **Legal, Accessibility & Clinical Sign-Off:** Production non-emergency automated ASL and emergency audio injection require documented legal/accessibility approval and evaluation with fluent Deaf ASL users and certified interpreters (RID/NAD).

---

## 6. Target Architecture Decision

Build **one centralized, multi-tenant ASL Gateway** (`apps/api/src/asl/`) with separate `AutomatedAslTranslationProvider` (`SignSpeakProvider`, `NexCortAslProviderStub`) and `HumanVriInterpretationProvider` (`SorensonVriProvider`) interfaces, backed by a dedicated nested SAM stack (`infra/nested/stack-app-sam-asl.yaml`) on Stack 2 `HttpApiId`, strict fail-closed production defaults, and reusable WCAG 2.2 AA web/mobile UI components across all NexCort iQ verticals.
