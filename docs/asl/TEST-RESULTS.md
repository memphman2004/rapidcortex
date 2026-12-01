# NexCort iQ Translate — ASL: Verification & Test Results

**Verification Date:** November 30, 2026  
**Environment:** Local development workspace (`/Volumes/Mac Mini/Coding Projects/Rapid Cortex`), Node `v20.19.1`, Vitest `v4.1.11`  
**Important Classification Notice:** All automated backend, provider contract, gateway, and UI component tests below ran in **mock / synthetic test modes** (`ASL_MOCK`, mocked HTTP transports, mocked `resolvePlainOrSecretArn`, and in-memory DynamoDB store fallback). **Zero live Sign-Speak or Sorenson vendor API calls were executed** because live vendor credentials and Sorenson enterprise API documentation have not yet been supplied. Passing unit/integration software tests do **not** validate clinical, legal, or linguistic interpretation reliability.

---

## 1. Automated Test Suite Summary (Vitest)

| Suite / File | Environment | Domain Covered | Tests | Passed | Failed | Verification Mode |
| --- | --- | --- | ---: | ---: | ---: | --- |
| `packages/shared/src/asl/asl.test.ts` | Node | Fail-closed policy defaults, state machine transitions (`NO_DOWNGRADE_TO_AI`), Sign-Speak confidence normalization, emergency escalation heuristics, duplicate interpreter guard, K-12 minor consent & schema validation | 6 | 6 | 0 | Unit (`VERIFIED` logic) |
| `packages/security/src/asl-rbac.test.ts` | Node | `AuthorizationService.canPerform()` across PSAP, Campus, Venue, Transit, Hospital, Call-Assist, and RC Admin roles (`200`/`true` vs `403`/`false` denials, `VENUE_GUEST_SERVICES` restrictions, audit event schema) | 4 | 4 | 0 | Unit (`VERIFIED` logic) |
| `apps/api/src/asl/providers.test.ts` | Node | `SignSpeakProvider` v1 Bearer vs Legacy `X-api-key` dual auth headers/schemas, `OUT_OF_QUOTA` / timeout normalization, `SorensonVriProvider` mode gates (`NOT_CONFIGURED`, `APPROVED_MANUAL_HANDOFF` domain allowlist, fail-closed `EMBEDDED_API`), `MockSorensonVriProvider` lifecycle | 5 | 5 | 0 | Contract (`MOCK TESTED` via mock HTTP transport) |
| `apps/api/src/asl/gateway.test.ts` | Node | Full session lifecycle (`POST` -> consent -> SL2T -> T2SL -> speech pipelines -> human escalation -> `DELETE` cleanup), emergency automated ASL block, audio-injection fail-closed lock, public caller single-session token + revocation, tenant usage isolation | 5 | 5 | 0 | Integration (`MOCK TESTED` via in-memory store & mock providers) |
| `apps/api/src/handlers/asl/http.test.ts` | Node | Lambda HTTP routing (`/v1/asl/*` and `/api/asl/*`), cross-tenant `agencyId` `403` isolation, unauthorized role `403` rejection, idempotency replay, K-12 guardian consent enforcement | 2 | 2 | 0 | Handler Integration (`MOCK TESTED`) |
| `apps/web/lib/runtime-flags.asl.test.ts` | Node | `isAslTranslationUiEnabled()` runtime flag behavior (`NEXT_PUBLIC_ENABLE_ASL_TRANSLATION`) | 1 | 1 | 0 | Unit |
| `apps/android-mobile/src/services/api/asl.test.ts` | Node | Mobile ASL API client endpoint formatting, auth bearer header injection, and normalized error handling | 1 | 1 | 0 | Unit (`MOCK TESTED` fetch) |
| **ASL Regression Suites** (`addon-catalog.vehicle-connect.test.ts`, `venue-guest-services-rbac.test.ts`, `role-nav.test.ts`) | Node | Backward compatibility of billing add-on catalog, Guest Services RBAC constraints, and 28-role navigation resolution | 55 | 55 | 0 | Regression |
| `apps/web/components/asl/AslComponents.test.tsx` | `jsdom` + RTL | `AslSessionWorkspace` (language selection, AI indicator, emergency/human interpreter request, text fallback, termination), `AslAdminConsole` (ARN-only config, separated unpriced charges, fail-closed policy toggles), `AslCallerPortal` (consent prompt, human escalation, accessible text) | 3 | 3 | 0 | UI Component (`MOCK TESTED` API client) |
| **TOTAL** | — | **11 Test Files** | **82** | **82** | **0** | **100% pass (82 / 82)** |

### Exact Observed Commands

```bash
# 1. Node ASL + regression suites (10 files, 79 tests)
./node_modules/.bin/vitest run --no-file-parallelism --maxWorkers=1 \
  packages/shared/src/asl/asl.test.ts \
  packages/shared/src/billing/addon-catalog.vehicle-connect.test.ts \
  packages/security/src/asl-rbac.test.ts \
  packages/security/src/venue-guest-services-rbac.test.ts \
  apps/api/src/asl/providers.test.ts \
  apps/api/src/asl/gateway.test.ts \
  apps/api/src/handlers/asl/http.test.ts \
  apps/web/lib/runtime-flags.asl.test.ts \
  apps/web/lib/navigation/role-nav.test.ts \
  apps/android-mobile/src/services/api/asl.test.ts
# Output: Test Files 10 passed (10), Tests 79 passed (79), Duration 137.39s, exit_code 0

# 2. Web UI ASL component tests (1 file, 3 tests)
./node_modules/.bin/vitest run --no-file-parallelism --maxWorkers=1 \
  apps/web/components/asl/AslComponents.test.tsx
# Output: Test Files 1 passed (1), Tests 3 passed (3), Duration 114.59s, exit_code 0
```

---

## 2. Typechecking, Syntax & Infrastructure Validation

| Check | Command / Scope | Outcome | Notes |
| --- | --- | --- | --- |
| **Shared & Security Builds** | `packages/shared` & `packages/security` build + `apps/api/vendor-packs/*.tgz` repack | **PASS (0 errors)** | Compiled `dist/` artifacts and updated root + API lockfile integrity hashes. |
| **API ASL Typecheck** | Targeted `tsc --noEmit` over `apps/api/src/asl/**/*.ts` & `apps/api/src/handlers/asl/**/*.ts` | **PASS (0 errors)** | Full-repo `apps/api` `tsc` over ~300 unrelated handlers exceeded 13m on external HFS+ I/O (`timed out`). |
| **Web ASL Typecheck** | Targeted `tsc --noEmit` over all ASL routes, BFF proxies, pages, components & modified vertical integrations | **PASS (0 ASL errors)** | 7 pre-existing unrelated errors observed in `apps/web/components/maps/*` and `als-map-context.tsx` (`rapid-cortex-maps` missing exports). |
| **Android / Expo Mobile Typecheck** | `apps/android-mobile` ASL modules (`asl.ts`, `client.ts`) + UI (`AslFieldCard.tsx`, `TranslateScreen.tsx`) | **0 logic errors; JSX blocked by monorepo type conflict** | `src/services/api/asl.ts` and `client.ts` pass cleanly. JSX components hit pre-existing monorepo-wide `TS2786` (`root @types/react` vs workspace `@types/react` 19 mismatch, identically affecting untouched `Button.tsx` and pre-existing screens). |
| **iOS Native Swift Check** | `swiftc -parse apps/ios-mobile/RapidCortexField/{RCAPIClient,RCAPIClient+Asl,TranslateRootView}.swift` | **PASS (0 syntax errors)** | Full Xcode / iOS Simulator project build was not executed in this CLI run. |
| **SAM ASL Stack Lint** | `sam validate --lint --template-file infra/nested/stack-app-sam-asl.yaml` | **PASS** | Valid SAM template; zero lint errors or warnings. |
| **SAM Data Layer Lint** | `sam validate --lint --template-file infra/nested/stack-data-layer.yaml` | **PASS** | Valid SAM template; zero lint errors or warnings. |
| **Root Template Validation** | `sam validate --template-file infra/template.yaml` | **PASS** | `sam validate --lint` on root reports 5 pre-existing unrelated findings (`HasAppSamNexiQIntelNestedStack`, `HasAppSamIqAnalyticsNestedStack`, `GuestAssistSessionSecretArn`), zero findings on `AppSamAslStack`. |
| **IAM NoValue Check** | `python3 scripts/check-iam-novalue-resources.py` | **PASS** | `69 templates` checked; zero `AWS::NoValue` entries inside IAM `Resource`/`Action` lists. |
| **IAM Policy Size Check** | `python3 scripts/check-iam-managed-policy-sizes.py --headroom 512` | **PASS** | `AppManagedPolicyAsl`: `771 bytes` (`12.5%` of `6,144 B` limit, `6` ARNs). |
| **API Gateway Retain Check** | `python3 scripts/protect-apigw-resources.py --check infra/nested/stack-app-sam-asl.yaml` | **PASS** | All `Route`/`Integration` resources include `DeletionPolicy: Retain` + `UpdateReplacePolicy: Retain`. |
| **Template Size Check** | `SKIP_SAM_BUILD_FOR_SIZE=1 bash scripts/infra-template-size-check.sh` | **PASS** | `stack-app-sam-asl.yaml`: `15,774 bytes` on disk (`17` top-level resources, well under `200 KB`). Full `sam build` size run failed early when `SAM_NODE_MODULES_SRC` was unset in shell. |

---

## 3. Acceptance Workflows (Section 17) Coverage Matrix

| # | Workflow | Status | Evidence & Notes |
| --- | --- | --- | --- |
| 1 | Authorized test caller opens ASL video session | `MOCK TESTED` | `gateway.test.ts`, `http.test.ts`, `AslCallerPortal` + `AslPublicFunction` scoped HS256 token tested. |
| 2 | Sign-Speak recognizes signing -> English text | `MOCK TESTED` | `providers.test.ts` + `gateway.test.ts` verified v1 Bearer & legacy `X-api-key` payloads against mock transport; live API key missing. |
| 3 | English text generates ASL avatar | `MOCK TESTED` | `providers.test.ts` + `gateway.test.ts` tested `/produce-sign` & batch poll; live API key missing. |
| 4 | Spoken English -> transcription -> ASL avatar | `MOCK TESTED` | `gateway.test.ts` exercised `speech_to_asl` pipeline through `asl-speech-pipeline.ts` + Sign-Speak mock. |
| 5 | ASL recognition -> optional synthesized speech | `MOCK TESTED` | `gateway.test.ts` verified `asl_to_speech` and confirmed unapproved call-channel audio injection is blocked (`AUDIO_INJECTION_BLOCKED`). |
| 6 | User requests qualified human interpreter | `MOCK TESTED` | `providers.test.ts` + `gateway.test.ts` tested `SorensonVriProvider` modes + `MockSorensonVriProvider`. Live Sorenson VRI API blocked by vendor. |
| 7 | Interpreter session status accurately displayed | `MOCK TESTED` | `AslComponents.test.tsx` + `gateway.test.ts` verified separated `providerState` / `interpreterState` and non-live connection disclaimers. |
| 8 | Automated session escalates to human workflow | `MOCK TESTED` | `gateway.test.ts` verified `ESCALATING` / `AWAITING_INTERPRETER`, preserved session transcript, and enforced `NO_DOWNGRADE_TO_AI`. |
| 9 | Provider outage preserves accessible alternatives | `MOCK TESTED` | `providers.test.ts` + `gateway.test.ts` verified circuit breaker / timeout fallback keeps session active with text & 711/local alternatives. |
| 10 | Session termination cleans up media & credentials | `MOCK TESTED` | `gateway.test.ts` verified `DELETE /sessions/:sessionId` revokes public caller token (`tokenRevoked: true`) and cleans ephemeral media refs. |
| 11 | Usage correctly attributed to originating tenant | `MOCK TESTED` | `gateway.test.ts` verified `USAGE#YYYY-MM` metering scoped to `AGENCY#{agencyId}` with unpriced vendor charges kept `null`. |
| 12 | Unauthorized tenant cannot access session | `MOCK TESTED` | `http.test.ts` + `gateway.test.ts` verified cross-tenant `agencyId` mismatch and unauthorized role both return `403`. |
| 13 | Production automated ASL stays disabled by default | `VERIFIED` (Config/Unit) | `asl.test.ts`, `stack-app-sam-asl.yaml` (`EnableAslAutomatedGlobal: false`), `env.ts` (`featureEnabled("ENABLE_ASL_AUTOMATED", false)`), `store.ts` (`createFailClosedAslPolicy`). |

---

## 4. Open Testing Gaps Before Staging/Production Sign-Off

1. **Live Sign-Speak Contract Verification:** Execute `SignSpeakProvider` against sandbox/live credentials stored in AWS Secrets Manager (`SIGN_SPEAK_V1_SECRET_ARN` / `SIGN_SPEAK_LEGACY_SECRET_ARN`) and capture real API responses + streaming WebSocket/WebRTC handshake traces.
2. **Sorenson Enterprise VRI Contract Verification:** Blocked until Sorenson enterprise onboarding provides official API documentation, sandbox credentials, and webhook schemas.
3. **Human Linguistic & Clinical Evaluation:** Conduct independent accuracy evaluations with fluent Deaf ASL users and certified interpreters (RID/NAD) measuring semantic accuracy, critical emergency terminology errors, end-to-end latency, signer framing variability, and escalation timing.
4. **Manual WCAG 2.2 AA & Cross-Device QA:** Run manual keyboard-only, VoiceOver, NVDA, browser screenshot capture against live Next.js staging (`app-staging.rapidcortex.us`), iOS Xcode Simulator/device tests, and Android Expo build verification.
