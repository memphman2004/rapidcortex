# Lambda packaging remediation (2026-11-25)

Account 158961537080 (nexcortiq-prod), stage `dev` (= live app.rapidcortex.us).

## 1. Root cause

Two independent packaging modes were forced through one global switch, `SAM_LEAN_BUILD`.

| Mode | Artifact | Works when | Breaks when |
|---|---|---|---|
| Lean | ~6.6 MB (`dist/` only) | the stack attaches `NodeDepsLayer` (~39 MB) | the stack has no layer: `Cannot find module 'jose'` / `'rapid-cortex-shared'` (`Runtime.ImportModuleError`, HTTP 500) |
| Bundled | ~43.5 MB (`dist/` + `node_modules`) | the stack has no layer | a layer is also attached: 43 + 39 + extras = 282,624,866 B > 262,144,000 B (250 MB) so `Function code combined with layers exceeds…` and CloudFormation rolls the whole nested tree back |

`scripts/env-api-dev.sh` exported `SAM_LEAN_BUILD=1` globally, so every stack built lean. Stacks without a layer
(AppSamStackV2, AppSam2, QR, RCS, hospital, ng911, CAD…) lost their dependencies. Turning lean off globally
double-bundled the layered stacks (AppSam3/4/5/6, escalation…) and tripped the 250 MB limit. `SAM_LEAN_BUILD=0`
does not disable it: the Makefile test is `[ -z "${SAM_LEAN_BUILD}" ]`, and `"0"` is non-empty.

Secondary factors: a manually attached orphan layer on five AppSamStackV2 functions, and QR functions carrying
layers that the template never declared.

## 2. Package sizes

| Artifact | Bytes | MB |
|---|---:|---:|
| Lean function zip | 6,572,059 | 6.3 |
| Bundled function zip (live on AppSamStackV2 + AppSam2) | 43,464,457 | 41.4 |
| NodeDepsLayer (`rapid-cortex-sam5-api-deps-dev:27`) | ~39,000,000 | ~37 |
| Bundled + layer (failed deploy) | 282,624,866 | 269.5 |
| Limit / warn threshold | 262,144,000 / 209,715,200 | 250 / 200 |

Gate measurement on the current build tree: AppSam5Stack (layered, 110 functions) max 57.2 MB unzipped including
layer; AppSamStackV2 (bundled) max 12.6 MB per function in the stale lean build tree.

## 3. Strategy per stack

Source of truth: `infra/lambda-deploy-strategies.yaml`.

- ZIP_BUNDLED: AppSamStackV2, AppSam2, hospital, transit, RCS, realtime, ng911, deception, billing, call-assist,
  features, CAD / bridge / mesh, QR, translate, sop-intel, grants, gis, location, loadout, milestone,
  physical-security, comms-intel, nexiq-intel, c2c, rms, mcp-watch. These have no layer, so full `node_modules`.
- ZIP_LAYERED: AppSam3/4/5/6, escalation, field, live-assist, rapid-iq(+pipeline), pre-arrival, vertical-alerts,
  analytics, business-cards, clery-act, nexiq-signals, leads-crm, psap-crm. Lean zip + NodeDepsLayer.
- CONTAINER_IMAGE: candidates only (AppSam6 Vision workers). Nothing migrated.

`deploy.sh` full-tree builds now ignore any global `SAM_LEAN_BUILD` and set `RC_LAMBDA_PATH_AWARE_LEAN=1`; the
Makefile then bundles any artifact whose build path matches a ZIP_BUNDLED stack and goes lean otherwise. Stack-mode
deploys apply the manifest strategy (unset vs `=1`). The `sam build --cached` cache is busted whenever the manifest
or Makefile changes.

## 4. Files modified / added

Added
- `infra/lambda-deploy-strategies.yaml`: strategy registry
- `scripts/lib/lambda-deploy-strategy.sh`, `scripts/lib/lambda_strategy_manifest.py`: lookup/apply helpers (no PyYAML)
- `scripts/check-lambda-package-limits.py`: pre-CloudFormation gate and readiness report
- `scripts/restore-bundled-lambda-code.sh`: audited, dry-run-first live restore with rollback capture
- `infra/lambda-container/` (`Dockerfile.node`, `Dockerfile.python-vision`, `.dockerignore`, `README.md`): opt-in scaffold

Modified
- `apps/api/Makefile`: path-aware lean, shared node_modules copy helper
- `scripts/deploy.sh`: strategy sourcing, full-tree env, cache fingerprint, gate before `sam deploy`
- `scripts/env-api-dev.sh`: removed global `export SAM_LEAN_BUILD=1` (this file is not tracked by git)
- `infra/nested/stack-app-sam-qr.yaml`: comment only, documents packaging and drift

Also this session: Camera AI crash fix (`scene-review-store.ts`, `VisionCommandCenter.tsx`) and disclaimer text.

## 5. Validation results

- Makefile (real `make build-function`, temp node_modules): layered + `SAM_LEAN_BUILD=1` is lean; unset on a bundled
  path bundles; `SAM_LEAN_BUILD=0` is still lean (documented trap); path-aware mode bundles AppSamStackV2,
  AppSam2Stack, AppSamQrStack even with a stray `SAM_LEAN_BUILD=1`, and stays lean on AppSam5Stack.
- Strategy helper under bash: correct strategy for logical, template and physical stack names; unregistered
  stacks fail closed (`RC_LAMBDA_UNKNOWN_STRATEGY=layered` overrides); `SAM_LEAN_BUILD=0` is unset in full-tree mode.
- Package gate on the stale build tree: AppSam5Stack passed (jose resolved through the layer via NODE_PATH, handler
  import reached env validation only). AppSamStackV2 was correctly BLOCKED, 53 functions with
  `BUNDLED_WITHOUT_NODE_MODULES` and `JOSE_MISSING`; this is the exact incident, caught before CloudFormation.
- `sam validate --lint` on `stack-app-sam-qr.yaml`: valid. `bash -n` on `deploy.sh` and `env-api-dev.sh`: OK.
- Live AppSam2 restore (21 functions, stack `rapid-cortex-dev-AppSam2Stack-1URVS591Q6ESS`): bundled 43,464,457 B zip,
  all handlers verified present first. Post-update invokes returned 401 or 404 from app code (not
  ImportModuleError); Health 200. Rollback zip saved at `/tmp/appsam2-restore/rollback/lean-6.5MB.zip`.
- AppSamStackV2: still on the bundled zip (43,464,457 B, 0 layers); `/api/health` 200.
- Not run: a full `deploy.sh` (plan requires explicit authorization), IAM shard checks (no IAM changes).

## 6. Follow-up restore of the remaining lean functions (applied 2026-11-25)

A live audit (`scripts/restore-bundled-lambda-code.sh --audit`) found 136 `rapid-cortex*` functions on the lean
6,572,059 B zip with no layer; 32 probed HTTP handlers all failed with `Cannot find module 'rapid-cortex-shared'`.
All 136 shared one `CodeSha256`, and its `dist/` and `package.json` were byte-identical to the bundled zip, so the
restore only adds `node_modules`. Applied to 135 functions (canary of 4, then 6 parallel shards: 135 updated,
0 skipped, 0 failed). `rapid-cortex-social-ring-webhook-dev` was deliberately left alone (Ring integration is suspended).

Verification: the 32 previously failing handlers now return 401/400/404 from app code (27 x 401). Exceptions:
`CadConnectorHttp` returns 503 "CAD Connector is not enabled" (intended flag); `PhysicalSecurityHttp` and
`PostCampusSecurityEvent` hit a second, separate bug (below). Rollback zips and per-function metadata are in
`/tmp/rc-restore-*/rollback` (not durable; copy before reboot if needed).

### Second bug: unexported `rapid-cortex-shared` subpath
`apps/api/src/physical-security/auth.ts` and `campus/campus-security-event-auth.ts` import
`rapid-cortex-shared/dist/rc-lite/webhook-signing`, but the package only exported `./rc-lite/webhook-signing`
(`ERR_PACKAGE_PATH_NOT_EXPORTED`). Fixed at the source by adding the `./dist/rc-lite/webhook-signing` export to
`packages/shared/package.json`, matching the existing `./dist/tenancy/*` aliases. Live: both functions run a
patched copy of the bundle (only that export added); both now reach app logic (PhysicalSecurity 401, campus 503
"webhook secret is not configured"). `PostCampusSecurityEvent` is on AppSam5 (layered) and its layer was cleared
for this, so the next CloudFormation deploy re-attaches the layer; that build includes the fixed export.

AppSam3/AppSam6 are classed ZIP_LAYERED by their templates but their live functions had no layer attached. The next
CloudFormation deploy of those stacks re-attaches the layer with the lean zip (correct for layered builds).

## 7. Cost impact

- Lambda: no per-GB cost for code storage within the account limit; larger ZIPs add ~1-2 s to cold start on the
  bundled stacks (init reads 43 MB vs 6.5 MB). Bundling avoids a second 39 MB layer download for the same functions.
- S3: each distinct bundled artifact is stored once per function set (SAM dedupes by hash); negligible.
- ECR (only if containers are adopted): storage ~$0.10/GB-month plus scan-on-push; no ECR cost today.
- Fargate/EC2 GPU: no change. Compute architecture remains Lambda ZIP + ECS Fargate (web).

## 8. Risks

- The strategy map must be updated when a stack gains or loses a layer; otherwise the gate blocks the deploy
  (intended). Unregistered stacks fail closed in stack mode.
- Hardlinked `node_modules` (`cp -al`) require source and `SAM_BUILD_DIR` on one volume; `deploy.sh` freezes a copy when they differ.
- Path-aware lean relies on SAM build directory names containing the logical stack name; verified against the
  existing build tree, but a renamed nested stack must be added to the manifest and `RC_BUNDLE_PATH_RE` in the Makefile.
- The gate's handler-import check treats env-config errors as warnings; only missing-module errors block.
- CloudFormation drift: functions updated directly (V2, AppSam2) match what the templates will build next; the next
  successful full deploy should be validated on dev first.
- Operator action pending: web ECS deploy (Camera AI fix, Live Assist tab) was not confirmed from this session
  (CodeBuild/ECS read permissions are denied for the deploy IAM user). RCS and escalation stacks remain undeployed.
