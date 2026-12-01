# NexCort iQ Translate — ASL Deployment Runbook

## 1. Environment & Safety Guardrails

- **AWS Account:** `158961537080` (`AWS_PROFILE=rapid-cortex`). Never run against `621957412915`.
- **Internal Drive Rule:** Run `deploy.sh` from an internal NVMe checkout (never `/Volumes/*` external drives for staging/prod deploys).
- **Production Lock:** Do **NOT** deploy to `DeploymentStage=dev` (live `app.rapidcortex.us`) or enable production automated ASL without explicit human authorization and legal/security sign-off.
- **Zero-Disruption Compatibility:** `AppSamAslStack` adds isolated DynamoDB (`AslTable`), ephemeral S3 (`AslMediaBucket`), `AslPublicTokenSecret`, and two Lambdas (`AslHttpFunction`, `AslPublicFunction`) mounted on existing Stack 2 `HttpApi`. No existing tables or routes are modified.

---

## 2. Infrastructure Change Summary

| Artifact | Purpose |
| --- | --- |
| `infra/nested/stack-app-sam-asl.yaml` | Nested SAM stack for ASL DynamoDB table (`DeletionPolicy: Retain`), ephemeral 24h S3 media bucket, Secrets Manager token secret, `AppManagedPolicyAsl` (771 B), `AslHttpFunction`, `AslPublicFunction`, HttpApi routes/integrations (`DeletionPolicy: Retain`), and 5xx CloudWatch alarms. |
| `infra/template.yaml` | Wires `IncludeAppSamAslNestedStack`, `SignSpeakV1SecretArn`, `SignSpeakLegacySecretArn`, `SorensonVriSecretArn`, `SorensonWebhookSecretArn`, `EnableAslAutomatedGlobal`, `AslPublicTokenSigningSecret`, and `ExistingAsl*` import parameters. |
| `infra/lambda-deploy-strategies.yaml` & `apps/api/Makefile` | Configures `AppSamAslStack` as `ZIP_BUNDLED` (`requires_jose: true`) on `nodejs22.x`. |
| `scripts/deploy.sh` | Validates `stack-app-sam-asl.yaml` with `sam validate --lint` and forwards ASL stack parameters. |

---

## 3. Environment Variables & Secrets Manager

### Web (`apps/web`)
- `NEXT_PUBLIC_ENABLE_ASL_TRANSLATION=1` (controls UI visibility; backend still fail-closed per tenant)
- `API_UPSTREAM_BASE_2` (Stack 2 endpoint serving `/api/asl/*`, `/api/v1/asl/*`, `/api/public/asl/*`)

### Backend Lambdas (`AppSamAslStack`)
- `ENABLE_ASL_TRANSLATION=true` (gateway mount enabled; tenant policies default off)
- `ENABLE_ASL_AUTOMATED=false` (fail-closed)
- `ENABLE_ASL_EMERGENCY_AUTOMATED=false` (fail-closed)
- `ASL_MOCK=false` (in staging/prod; `"true"`/`"1"` for local/CI mock tests only)
- `SORENSON_INTEGRATION_MODE=NOT_CONFIGURED`
- `ASL_VENDOR_TIMEOUT_MS=12000`
- `SIGN_SPEAK_BASE_URL=https://api.sign-speak.com`
- `ASL_TABLE` (`AslTable` physical name)
- `ASL_MEDIA_BUCKET` (`AslMediaBucket` bucket name)
- `ASL_PUBLIC_TOKEN_SECRET_ARN` (Secrets Manager ARN)
- `SIGN_SPEAK_V1_SECRET_ARN` (optional Secrets Manager ARN JSON `{"apiKey":"..."}` or `{"bearerToken":"..."}`)
- `SIGN_SPEAK_LEGACY_SECRET_ARN` (optional Secrets Manager ARN JSON `{"apiKey":"..."}`)
- `SORENSON_VRI_SECRET_ARN` (optional Secrets Manager ARN — only after enterprise onboarding)
- `SORENSON_WEBHOOK_SECRET_ARN` (optional Secrets Manager ARN for webhook HMAC)

---

## 4. Database Migration Plan

- `AslTable` is a new standalone single-table DynamoDB resource (`rapid-cortex-asl-{stage}`) with `pk` (`AGENCY#${agencyId}`), `sk`, and `GSI1` (`gsi1pk` / `gsi1sk`), PITR, SSE, and TTL (`expiresAt`).
- **Zero destructive migrations:** zero changes to existing `Incidents`, `Translate`, `RapidVision`, or `CallAssist` tables.
- Pre-provisioned import parameters (`ExistingAslTableName`, `ExistingAslMediaBucketName`, `ExistingAslPublicTokenSecretArn`) follow the repo's pre-provisioned CloudFormation pattern.

---

## 5. Staging Deployment Sequence

```bash
# 1. Rebuild workspace packages & pack vendor tarballs
bash scripts/refresh-api-vendor-packs.sh

# 2. Pre-flight template & IAM checks
bash scripts/infra-template-size-check.sh
python3 scripts/check-iam-novalue-resources.py
python3 scripts/check-iam-managed-policy-sizes.py --headroom 512
python3 scripts/protect-apigw-resources.py --check infra/nested/stack-app-sam-asl.yaml
sam validate --lint --template-file infra/nested/stack-app-sam-asl.yaml

# 3. Deploy to staging from internal NVMe path
source scripts/env-api-staging.sh
bash scripts/deploy.sh staging
```
