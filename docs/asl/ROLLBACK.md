# NexCort iQ Translate — ASL Rollback & Support Runbook

## 1. Instant Fail-Closed Feature Kill Switches (Zero Re-Deploy)

1. **Disable Automated ASL Tenant-Wide or Platform-Wide:**
   - Via Admin Console (`/rc-admin/asl` or `/{jurisdiction}/admin/asl`): uncheck **Automated ASL** and **ASL Enabled**, or set **Sorenson Mode** to `NOT_CONFIGURED`.
2. **Disable Lambda Gateway Endpoints:**
   - Update CloudFormation parameters or Lambda env on `AslHttpFunction` and `AslPublicFunction`:
     - `ENABLE_ASL_TRANSLATION=false` (immediately returns HTTP 503 while preserving core dispatch, CAD, iQ Vision, Ivorie, and 911 audio).
3. **Disable Web UI Surfaces:**
   - Set `NEXT_PUBLIC_ENABLE_ASL_TRANSLATION=0` in ECS task definition and recycle SSR tasks.

---

## 2. CloudFormation Stack Rollback (`AppSamAslStack`)

- All DynamoDB, S3 (`AslMediaBucket`), and HTTP API Gateway v2 `Route` / `Integration` resources carry `DeletionPolicy: Retain` and `UpdateReplacePolicy: Retain` so rollback never drops persistent audit/consent records or collides on live Stack 2 HTTP API routes.
- To disable the nested ASL stack without touching Stack 1–5:
  1. Deploy parent stack with parameter `IncludeAppSamAslNestedStack=false`.
  2. Retained `AslTable`, `AslMediaBucket`, and `AslPublicTokenSecret` stay safely intact in AWS; supply `ExistingAslTableName`, `ExistingAslMediaBucketName`, and `ExistingAslPublicTokenSecretArn` when re-enabling.

---

## 3. Operational Support Runbook

| Symptom | Root Cause | Immediate Remediation |
| --- | --- | --- |
| `POLICY_DISABLED` (403) | Fail-closed governance default active | Keep disabled until agency onboarding, legal approval, and security review are recorded. |
| `EMERGENCY_AUTOMATED_BLOCKED` (403) | Automated AI requested on emergency call | Expected safety behavior. Route caller to **Qualified Human VRI**, accessible text fallback, or 711 TRS. |
| `CIRCUIT_OPEN` / `VENDOR_TIMEOUT` (503) | Sign-Speak endpoint degraded or unreachable | Caller session remains active with accessible two-way text & manual interpreter handoff alternatives. Circuit auto-recovers in 30s (`HALF_OPEN`). |
| `WEBHOOK_REPLAY` (409) | Duplicate `eventId` delivered by Sorenson webhook | Safe idempotency drop; verify webhook retry logs in CloudWatch. |
| `DUPLICATE_INTERPRETER_REQUEST` (409) | Double-click or retry while interpreter request active | Existing assignment is returned cleanly; inspect `interpreterState`. |
| `VENDOR_NOT_VERIFIED` (501/403) | Sorenson `EMBEDDED_API` selected before docs/contract tests | Switch tenant to `APPROVED_MANUAL_HANDOFF` with verified `https://*.sorenson.com` link or `NOT_CONFIGURED`. |
