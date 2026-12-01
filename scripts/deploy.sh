#!/usr/bin/env bash
set -euo pipefail
# One-command deploy: build workspaces and deploy SAM backend with optional domain parameters.
# Usage: ./scripts/deploy.sh [dev|staging|prod|pilot] [--changeset-only|--no-execute-changeset] [--vpc]
# Requires: AWS CLI, SAM CLI, npm, credentials for the target account.
# Nested stacks require CAPABILITY_AUTO_EXPAND (applied below).
#
# Preflight:
# - EXPECTED_AWS_ACCOUNT_ID optional; mismatch prints a loud WARN before deploy proceeds.
# - Production HttpApi CORS via HTTP_API_CORS_ORIGINS must be HTTPS origins only (see validation below).
# - Template size gate: scripts/infra-template-size-check.sh after sam build.
# - API vendor packs: scripts/lib/prepare-api-vendor-for-sam.sh runs refresh-api-vendor-packs.sh
#   before every SAM build (required when packages/shared|security|integrations types change).
#
# Optional env:
# - ROOT_DOMAIN (default: rapidcortex.us)
# - API_SUBDOMAIN_PREFIX (default: api; staging defaults to api-staging)
# - I_UNDERSTAND_DEV_IS_PROD=1 required for `deploy.sh dev` (that stack is live production)
# - P0 before sam deploy: vitest cross-tenant isolation, live isolation JWTs
#   (API_URL, AGENCY_A_JWT, AGENCY_B_JWT), check-prod-mock-flags.py, check-go-no-go-p0.py
# - EXISTING_BILLING_PAYMENT_INSTRUCTIONS_SECRET_ARN / EXISTING_BILLING_SES_CREDENTIALS_SECRET_ARN
#   skip DataLayer secret create when those names already exist (staging recreate)
# - CAD_BRIDGE_VPC_ID / CAD_BRIDGE_VPC_SUBNET_IDS / CAD_BRIDGE_VPC_SECURITY_GROUP_ID
#   optional VPC for CAD Bridge Lambdas (on-prem CAD). Pass --vpc to require all three.
# - API_DOMAIN_CERT_ARN (imported ACM ARN; same region as stack)
# - ROUTE53_HOSTED_ZONE_ID (optional; if set without API_DOMAIN_CERT_ARN, stack requests ACM cert via DNS)
# - APP_CNAME_TARGET
# - ADMIN_CNAME_TARGET
# - WWW_CNAME_TARGET
# - HTTP_API_CORS_ORIGINS (comma-separated; forwarded to SAM HttpApiCorsAllowedOrigins)
# - SKIP_CORS_CHECK=1 to skip the non-dev CORS reminder below
# - APP_NAME (default: rapid-cortex) → Sam parameter AppName; also default stack name prefix
# - STACK_NAME (optional) → CloudFormation stack name; default ${APP_NAME}-${STAGE}
# - DDB_TABLE_PREFIX, DDB_BILLING_MODE, DDB_ENABLE_PITR (true|false|auto)
# - COGNITO_USER_POOL_NAME, COGNITO_APP_CLIENT_NAME, COGNITO_DOMAIN_PREFIX,
#   COGNITO_CALLBACK_URLS, COGNITO_LOGOUT_URLS, COGNITO_GENERATE_SECRET
# - SNS_EMAIL_SUBSCRIPTION, SNS_SMS_TEST_NUMBER
# - SES_IDENTITY_TYPE (email|domain), SES_IDENTITY_VALUE, SES_CONFIGURATION_SET_NAME
# - ENABLE_API_WAF (true|false) → EnableApiWaf; optional WAF_RATE_LIMIT_5M, TRANSCRIPT_RETENTION_POLICY_DAYS
# - ENABLE_CLOUD_TRAIL (true|false) → EnableCloudTrail. Live DeploymentStage=dev MUST stay false
#   (Option B trail rapid-cortex-cloudtrail-prod). true would create a second trail + Object Lock
#   COMPLIANCE bucket. deploy.sh sources scripts/lib/soc2-live-production-overrides.sh on STAGE=dev
#   (forces DDB_ENABLE_PITR=true; rejects CAD write-back and SAM CloudTrail create).
# - INCLUDE_DATA_LAYER_NESTED_STACK=false for legacy dev stacks whose DynamoDB/S3 already live on the root stack
#   (same names as nested stack-data-layer). Requires FLAT_DATA_LAYER_BILLING_PAYMENT_INSTRUCTIONS_SECRET_ARN and
#   FLAT_DATA_LAYER_BILLING_SES_CREDENTIALS_SECRET_ARN (full Secrets Manager ARNs). Default: nested data layer enabled.
# - INCLUDE_APP_SAM_ALARMS_NESTED_STACK=false (dev only): skip nested stack-app-alarms.yaml so AppSamStack can refresh
#   outputs (e.g. QaHttpFunctionName) without GetAtt failures from a stale paused nested stack. Non-dev deployments
#   must keep alarms enabled (Rules in template.yaml). Omit or set true after AppSamStack is healthy; default true.
# - INCLUDE_APP_SAM_BILLING_NESTED_STACK=false: skip nested AppSamBillingStack when a leftover DELETE_FAILED
#   nested stack still owns named billing Lambdas/SQS/IAM. Default true.
# - INCLUDE_APP_SAM_FEATURES_NESTED_STACK=false: skip nested AppSamFeaturesStack when Retain DynamoDB
#   tables already exist (standalone/prior Features deploy). Default true.
# - SAM_BUILD_USE_CACHE=0 force full rebuild (--no-cached). Default: 1 (cached incremental).
# - SAM_PARALLEL=0 disables sam build --parallel (default 1).
# - SAM_USE_CONTAINER=1 adds `sam build --use-container` for the whole tree (slow). The Rapid Vision
#   Python transcript worker Makefile packages source only by default (no Docker). Set
#   VISION_DOCKER_BUILD=1 to compile amazon-transcribe/aiohttp in a Lambda Python 3.11 container.
# - SAM_BUILD_IN_SOURCE=1 builds in source (reuses prepared node_modules); default 1.
# - SAM_NODE_MODULES_SRC absolute path to apps/api/node_modules for NodeDepsLayer / function
#   Makefiles. Default: $ROOT/apps/api/node_modules. Required when SAM_BUILD_IN_SOURCE=0
#   because the copied layer cwd has no ../node_modules (rsync exit 23).
# - NODE_OPTIONS defaults to --max-old-space-size=8192 for SAM/npm memory headroom (override per-run if needed).
# - SAM_BUILD_DIR explicit sam build output directory (mkdir -p before build). If unset, defaults to a
#   per-run repo-root path under .rapid-cortex-sam-build/ (not $TMPDIR) so we avoid fragile recursive cleanup
#   on external/APFS volumes and avoid errno 28 on /var/folders when the boot volume is low.
# - BUILD_WEB_BEFORE_SAM=1 run `npm run build -w rapid-cortex-web` before sam build (off by default: SAM bundles
#   Lambda code from apps/api only; Next.js belongs to ECS/CodeBuild/S3 pipelines, not this script)
# - SKIP_CFN_DIAG_ON_DEPLOY_FAIL=1 skip AWS CLI stack-event diagnostics after a failed sam deploy (default: run them).
# IAM role/policy names for the deploy principal are not stack parameters.
# Use scripts/deploy-iam.sh (or deploy-from-env.sh with IAM_ROLE_NAME + IAM_POLICY_NAME) before SAM deploy.

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# ── Deploy mode parsing (Phase 5 — 2026-11-17) ──────────────────────────────
# Modes:
#   deploy.sh <stage>                     → full deploy (backward compat)
#   deploy.sh full <stage>                → full nested-tree deploy
#   deploy.sh preview <stage>             → changeset preview, no execution
#   deploy.sh stack <stage> <template>    → standalone stack deploy only
#
# Stack mode deploys a single standalone template (templates NOT in template.yaml
# parent tree). Use for: stack-data-layer, stack-cad-*, stack-lex, stack-app-alarms-2,
# stack-app-sam-3-contacts, etc.
#
# For nested stacks in template.yaml (AppSamCallAssistStack2, etc.), use the full
# deploy — CloudFormation's incremental changeset skips unchanged nested stacks.
# ─────────────────────────────────────────────────────────────────────────────
DEPLOY_MODE="full"
STAGE=""
CHANGESET_ONLY=0
USE_CAD_BRIDGE_VPC=0
DEPLOY_STACK_TEMPLATE=""
CONFIRM_STACK_REMOVALS="${CONFIRM_STACK_REMOVALS:-0}"

_first_arg="${1:-}"
case "$_first_arg" in
  full)
    DEPLOY_MODE="full"
    shift
    ;;
  preview)
    DEPLOY_MODE="preview"
    CHANGESET_ONLY=1
    shift
    ;;
  stack)
    DEPLOY_MODE="stack"
    shift
    if [[ $# -lt 2 ]]; then
      echo "Usage: $0 stack <stage> <template-name>" >&2
      echo "  template-name: basename of infra/nested/*.yaml, e.g. stack-data-layer" >&2
      exit 1
    fi
    ;;
  dev | staging | prod | pilot) : ;; # fall through — first arg is stage (compat)
  "")
    echo "Usage: $0 [full|preview|stack] <stage> [--vpc] [--changeset-only]" >&2
    exit 1
    ;;
esac

for arg in "$@"; do
  case "$arg" in
    dev | staging | prod | pilot) STAGE="$arg" ;;
    --changeset-only | --no-execute-changeset) CHANGESET_ONLY=1 ;;
    --vpc) USE_CAD_BRIDGE_VPC=1 ;;
    --confirm-stack-removals) CONFIRM_STACK_REMOVALS=1 ;;
    *)
      if [[ "$DEPLOY_MODE" == "stack" && -z "$DEPLOY_STACK_TEMPLATE" && "$arg" != -* ]]; then
        DEPLOY_STACK_TEMPLATE="$arg"
      else
        echo "Unknown argument: $arg" >&2
        echo "Usage: $0 [full|preview|stack] [dev|staging|prod|pilot] [--changeset-only] [--vpc]" >&2
        exit 1
      fi
      ;;
  esac
done

if [[ -z "$STAGE" ]]; then
  echo "Usage: $0 [full|preview|stack] [dev|staging|prod|pilot] [--changeset-only] [--vpc]" >&2
  exit 1
fi

# Stack mode: validate template name and deploy directly
if [[ "$DEPLOY_MODE" == "stack" ]]; then
  if [[ -z "$DEPLOY_STACK_TEMPLATE" ]]; then
    echo "Usage: $0 stack $STAGE <template-name>" >&2
    echo "  template-name: basename of infra/nested/*.yaml, e.g. stack-data-layer" >&2
    exit 1
  fi
  # Resolve template path
  STACK_TPL=""
  if [[ -f "${ROOT}/infra/nested/${DEPLOY_STACK_TEMPLATE}.yaml" ]]; then
    STACK_TPL="${ROOT}/infra/nested/${DEPLOY_STACK_TEMPLATE}.yaml"
  elif [[ -f "${ROOT}/infra/nested/${DEPLOY_STACK_TEMPLATE}" ]]; then
    STACK_TPL="${ROOT}/infra/nested/${DEPLOY_STACK_TEMPLATE}"
  elif [[ -f "${ROOT}/infra/${DEPLOY_STACK_TEMPLATE}.yaml" ]]; then
    STACK_TPL="${ROOT}/infra/${DEPLOY_STACK_TEMPLATE}.yaml"
  else
    echo "ERROR: Template not found: ${DEPLOY_STACK_TEMPLATE}" >&2
    echo "  Looked in: infra/nested/${DEPLOY_STACK_TEMPLATE}.yaml" >&2
    exit 1
  fi
  # Derive stack name: strip "stack-" prefix, append stage
  STACK_BASE="${DEPLOY_STACK_TEMPLATE%.yaml}"
  STACK_BASE="${STACK_BASE#stack-}"
  DERIVED_STACK_NAME="rapid-cortex-${STACK_BASE}-${STAGE}"
  echo "═══════════════════════════════════════════════════════"
  echo " STACK-SPECIFIC DEPLOY"
  echo " Template: $STACK_TPL"
  echo " Stack:    $DERIVED_STACK_NAME"
  echo " Stage:    $STAGE"
  echo "═══════════════════════════════════════════════════════"
  # Validate template (plain validate — not lint — to avoid W3011 blocking infra-only stacks)
  sam validate --template-file "$STACK_TPL" || {
    echo "ERROR: sam validate failed for $STACK_TPL" >&2
    exit 1
  }
  # Per-stack packaging strategy; unregistered (e.g. data-layer, alarms) stacks have no ZIP Lambdas to size.
  # shellcheck source=scripts/lib/lambda-deploy-strategy.sh
  source "${ROOT}/scripts/lib/lambda-deploy-strategy.sh"
  RC_LAMBDA_UNKNOWN_STRATEGY=layered rc_apply_lambda_strategy "${DEPLOY_STACK_TEMPLATE%.yaml}" || exit 1
  NO_EXEC_ARGS=()
  [[ "$CHANGESET_ONLY" -eq 1 ]] && NO_EXEC_ARGS+=(--no-execute-changeset)
  # sam deploy --resolve-s3 handles Lambda code packaging automatically.
  # For Lambda-containing stacks, TypeScript must be compiled first (npm run build -w rapid-cortex-api).
  sam deploy \
    --template-file "$STACK_TPL" \
    --stack-name "$DERIVED_STACK_NAME" \
    --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM CAPABILITY_AUTO_EXPAND \
    --resolve-s3 \
    --no-confirm-changeset \
    --no-fail-on-empty-changeset \
    --parameter-overrides "DeploymentStage=${STAGE}" \
    "${NO_EXEC_ARGS[@]+"${NO_EXEC_ARGS[@]}"}" || {
    echo "ERROR: Stack deploy failed: $DERIVED_STACK_NAME" >&2
    exit 1
  }
  echo "✅ Stack deploy complete: $DERIVED_STACK_NAME"
  exit 0
fi

# Preview mode message
if [[ "$DEPLOY_MODE" == "preview" ]]; then
  echo "═══════════════════════════════════════════════════════"
  echo " CHANGESET PREVIEW MODE — no changes will be deployed"
  echo " Review the changeset output, then re-run without 'preview'"
  echo "═══════════════════════════════════════════════════════"
fi

if [[ "$STAGE" != "dev" && -z "${HTTP_API_CORS_ORIGINS:-}" && "${SKIP_CORS_CHECK:-}" != "1" ]]; then
  echo "WARN: HTTP_API_CORS_ORIGINS is empty for ${STAGE}. Set comma-separated https origins (no spaces), e.g.:" >&2
  echo "  HTTP_API_CORS_ORIGINS=https://www.rapidcortex.us,https://www.example.org $0 ${STAGE}" >&2
  echo "Or export SKIP_CORS_CHECK=1 to deploy anyway." >&2
  exit 1
fi

if [[ "$STAGE" == "prod" || "$STAGE" == "staging" ]] && [[ -n "${HTTP_API_CORS_ORIGINS:-}" ]]; then
  if [[ "$(echo "${HTTP_API_CORS_ORIGINS}" | tr '[:upper:]' '[:lower:]')" == *\** ]]; then
    echo "ERROR: ${STAGE} HTTP_API_CORS_ORIGINS must not use wildcard '*'. Use explicit https origins." >&2
    exit 1
  fi
  if [[ "$STAGE" == "prod" ]] && { [[ "${HTTP_API_CORS_ORIGINS}" == *localhost* || "${HTTP_API_CORS_ORIGINS}" == *127.0.0.1* ]]; }; then
    echo "ERROR: Production HTTP_API_CORS_ORIGINS must not include localhost or 127.0.0.1." >&2
    exit 1
  fi
  ORIG_IFS="$IFS"
  IFS=,
  for origin in ${HTTP_API_CORS_ORIGINS}; do
    o="$(echo "${origin}" | awk '{$1=$1};1')"
    [[ -z "$o" ]] && continue
    if [[ "$STAGE" == "prod" && "$o" == http:* ]]; then
      echo "ERROR: Production HTTP_API_CORS_ORIGINS must use https:// only. Rejected: ${o}" >&2
      IFS="$ORIG_IFS"
      exit 1
    fi
    if [[ "$o" != https://* && "$o" != http://localhost:* && "$o" != http://127.0.0.1:* ]]; then
      echo "ERROR: HTTP_API_CORS_ORIGINS must be HTTPS URLs (http://localhost is allowed on staging only). Rejected: ${o}" >&2
      IFS="$ORIG_IFS"
      exit 1
    fi
    if [[ "$STAGE" == "prod" && "$o" != https://* ]]; then
      echo "ERROR: Production HTTP_API_CORS_ORIGINS must be HTTPS URLs (scheme required). Rejected: ${o}" >&2
      IFS="$ORIG_IFS"
      exit 1
    fi
  done
  IFS="$ORIG_IFS"
fi

if [[ -n "${EXPECTED_AWS_ACCOUNT_ID:-}" ]] && command -v aws >/dev/null 2>&1; then
  cur_acct=""
  cur_acct="$(aws sts get-caller-identity --query Account --output text 2>/dev/null || echo "")"
  if [[ -n "${cur_acct:-}" && "${cur_acct}" != "${EXPECTED_AWS_ACCOUNT_ID}" ]]; then
    echo "========================================================" >&2
    echo "WARN: AWS CLI account (${cur_acct}) != EXPECTED_AWS_ACCOUNT_ID (${EXPECTED_AWS_ACCOUNT_ID})." >&2
    echo "Unset EXPECTED_AWS_ACCOUNT_ID or switch credentials before production deploy." >&2
    echo "========================================================" >&2
    sleep 2
  fi
fi

if [[ "${INCLUDE_DATA_LAYER_NESTED_STACK:-true}" == "false" ]]; then
  if [[ -z "${FLAT_DATA_LAYER_BILLING_PAYMENT_INSTRUCTIONS_SECRET_ARN:-}" || -z "${FLAT_DATA_LAYER_BILLING_SES_CREDENTIALS_SECRET_ARN:-}" ]]; then
    echo "ERROR: INCLUDE_DATA_LAYER_NESTED_STACK=false requires both billing secret ARNs:" >&2
    echo "  export FLAT_DATA_LAYER_BILLING_PAYMENT_INSTRUCTIONS_SECRET_ARN=\"\$(aws secretsmanager describe-secret --secret-id rapid-cortex/billing/payment-instructions --query ARN --output text)\"" >&2
    echo "  export FLAT_DATA_LAYER_BILLING_SES_CREDENTIALS_SECRET_ARN=\"\$(aws secretsmanager describe-secret --secret-id rapid-cortex/billing/ses-credentials --query ARN --output text)\"" >&2
    exit 1
  fi
fi

if [[ "${INCLUDE_APP_SAM_ALARMS_NESTED_STACK:-true}" == "false" && "$STAGE" != "dev" ]]; then
  echo "ERROR: INCLUDE_APP_SAM_ALARMS_NESTED_STACK=false is dev-only (template Rules require alarms for staging/pilot/prod)." >&2
  exit 1
fi

# Operational mapping in account 158961537080: DeploymentStage=dev is LIVE (app.rapidcortex.us).
# Engineering work belongs on DeploymentStage=staging (app-staging.rapidcortex.us).
if [[ "$STAGE" == "dev" && "${I_UNDERSTAND_DEV_IS_PROD:-}" != "1" ]]; then
  echo "ERROR: ./scripts/deploy.sh dev updates LIVE production (rapid-cortex-dev / app.rapidcortex.us / api.rapidcortex.us)." >&2
  echo "  Engineering: source scripts/env-api-staging.sh && $0 staging" >&2
  echo "  Intentional live deploy: source scripts/env-api-dev.sh (sets I_UNDERSTAND_DEV_IS_PROD=1) then $0 dev" >&2
  exit 1
fi

if [[ "$STAGE" == "dev" ]]; then
  # SOC 2 live lock-in: PITR on; SAM CloudTrail stays off (Option B trail);
  # CAD write-back fail-closed. See docs/security-compliance/soc2/SYSTEM-BOUNDARY.md
  # shellcheck source=scripts/lib/soc2-live-production-overrides.sh
  source "${ROOT}/scripts/lib/soc2-live-production-overrides.sh"
  rc_soc2_apply_live_production_overrides
  # SOC2 forces CAD_WRITEBACK_ENABLED=false so this script will not *enable* write-back.
  # Unset the override so we do not pass CadWritebackEnabled=false and disable an
  # already-approved live pilot (current stack value is kept via UsePreviousValue).
  unset CAD_WRITEBACK_ENABLED
fi

if [[ "$STAGE" == "staging" ]]; then
  export API_SUBDOMAIN_PREFIX="${API_SUBDOMAIN_PREFIX:-api-staging}"
  if [[ "${CAD_WRITEBACK_ENABLED:-}" == "true" ]]; then
    echo "ERROR: CAD_WRITEBACK_ENABLED=true is not allowed on staging (engineering). Keep write-back fail-closed." >&2
    exit 1
  fi
  if [[ "${MANAGE_API_DOMAIN_DNS:-}" != "false" ]]; then
    echo "ERROR: staging requires MANAGE_API_DOMAIN_DNS=false so this stack cannot steal api.rapidcortex.us / api4 / api5 DNS." >&2
    echo "  source scripts/env-api-staging.sh before $0 staging" >&2
    exit 1
  fi
  if [[ -n "${ROUTE53_HOSTED_ZONE_ID:-}" || -n "${API_DOMAIN_CERT_ARN:-}" ]]; then
    echo "ERROR: staging API must not set ROUTE53_HOSTED_ZONE_ID or API_DOMAIN_CERT_ARN (custom domains api/api4/api5 on the live zone)." >&2
    echo "  Web SSR DNS for app-staging.rapidcortex.us is scripts/deploy-web-ssr.sh, not this API stack." >&2
    exit 1
  fi
  if [[ "${API_SUBDOMAIN_PREFIX}" == "api" ]]; then
    echo "ERROR: staging ApiSubdomainPrefix=api would collide with live api.rapidcortex.us if a cert is ever attached." >&2
    echo "  export API_SUBDOMAIN_PREFIX=api-staging" >&2
    exit 1
  fi
fi

if [[ "${SKIP_SAM_VALIDATE:-0}" == "1" ]]; then
  echo "SKIP_SAM_VALIDATE=1 — skipping sam validate / lint"
else
echo "SAM validate (nested stacks use --lint; root is nested-stack parent only)..."
# Root template has no Transform; `sam validate --lint` on it still expands children and can emit
# false-positive W8001 from inlining. Nested templates are the authoritative SAM lint surface.
sam validate --template-file "${ROOT}/infra/template.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-data-layer.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-qr.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-business-cards.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-2.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-2-billing.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-2-hospital.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-transit.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-cad.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-3.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-4.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-5.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-pre-arrival.yaml"
sam validate --template-file "${ROOT}/infra/nested/stack-cad-event-bus.yaml"
sam validate --template-file "${ROOT}/infra/nested/stack-cad-session-open.yaml"
sam validate --template-file "${ROOT}/infra/nested/stack-cad-writeback-alarms.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-milestone.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-physical-security.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-location.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-gis.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-cad-bridge.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-cad-mesh.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-features.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-comms-intel.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-c2c.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-call-assist.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-sop-intel.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-translate.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-asl.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-6.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-alarms-2.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-data-layer-loadout.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-loadout.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-data-layer-grants.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-grants.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-data-layer-nexiq-intel.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-nexiq-intel.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-nexiq-signals.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-analytics.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-mcp-watch.yaml"
# Section 5c: W3011 warnings resolved — all Route/Integration resources now have both
# DeletionPolicy and UpdateReplacePolicy: Retain (protect-apigw-resources.py 2026-11-23).
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-escalation.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-field.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-live-assist.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-rapid-iq.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-rapid-iq-pipeline.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-rms.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-2-rcs.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-2-realtime.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-2-ng911.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-clery-act.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-vertical-alerts.yaml"
# Section 5a: standalone templates deployed via individual deploy-*.sh scripts (added 2026-11-17)
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-3-contacts.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-3-psap-crm.yaml"
# Hiring stack: plain validate — API GW Route/Integration resources carry DeletionPolicy: Retain
# without UpdateReplacePolicy (W3011), same pattern as the cad-* stacks above. Deployed separately.
sam validate --template-file "${ROOT}/infra/nested/stack-app-sam-3-hiring.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-3-leads-crm.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-3-marketing.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-3-pricing-catalog.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-3-deployments-map.yaml"
sam validate --lint --template-file "${ROOT}/infra/nested/stack-app-sam-2-deception.yaml"
fi

echo "IAM managed policy size preflight (6,144-byte cap)..."
python3 "${ROOT}/scripts/check-iam-managed-policy-sizes.py" --headroom 512
echo "IAM AWS::NoValue Resource/Action preflight..."
python3 "${ROOT}/scripts/check-iam-novalue-resources.py"
echo "API GW Route/Integration rollback-protection preflight..."
# Opt-in bypass only: SKIP_APIGW_PROTECT_CHECK=1. Default is enforced. Use only after reviewing
# the changeset (--changeset-only) confirms no Route/Integration is replaced or removed.
if [[ "${SKIP_APIGW_PROTECT_CHECK:-0}" == "1" ]]; then
  echo "WARN: SKIP_APIGW_PROTECT_CHECK=1 — skipping Route/Integration DeletionPolicy/UpdateReplacePolicy preflight." >&2
else
  python3 "${ROOT}/scripts/protect-apigw-resources.py" --check
fi

ROOT_DOMAIN="${ROOT_DOMAIN:-rapidcortex.us}"
API_SUBDOMAIN_PREFIX="${API_SUBDOMAIN_PREFIX:-api}"
API_DOMAIN_CERT_ARN="${API_DOMAIN_CERT_ARN:-}"
ROUTE53_HOSTED_ZONE_ID="${ROUTE53_HOSTED_ZONE_ID:-}"
APP_CNAME_TARGET="${APP_CNAME_TARGET:-}"
ADMIN_CNAME_TARGET="${ADMIN_CNAME_TARGET:-}"
WWW_CNAME_TARGET="${WWW_CNAME_TARGET:-}"
HTTP_API_CORS_ORIGINS="${HTTP_API_CORS_ORIGINS:-}"
APP_NAME="${APP_NAME:-rapid-cortex}"
STACK_NAME="${STACK_NAME:-${APP_NAME}-${STAGE}}"
# SAM build defaults are intentionally conservative due observed hangs on large parallel cached builds.
# You can opt back into faster behavior per-run:
#   SAM_BUILD_USE_CACHE=1 SAM_PARALLEL=1 SAM_BUILD_IN_SOURCE=0 bash scripts/deploy.sh dev
SAM_BUILD_USE_CACHE="${SAM_BUILD_USE_CACHE:-1}"
SAM_PARALLEL="${SAM_PARALLEL:-0}"
SAM_BUILD_IN_SOURCE="${SAM_BUILD_IN_SOURCE:-1}"
NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=8192}"
export NODE_OPTIONS
export SAM_NODE_MODULES_SRC="${SAM_NODE_MODULES_SRC:-${ROOT}/apps/api/node_modules}"

# Resolve ffmpeg layer early so VISION_DOCKER_BUILD can be set before sam build.
# Live captions need amazon-transcribe wheels compiled for Amazon Linux; without
# VISION_DOCKER_BUILD=1 the transcript worker packages as ~6KB source-only.
if [[ -z "${FFMPEG_LAYER_ARN:-}" ]]; then
  FFMPEG_LAYER_ARN="$(
    aws lambda list-layer-versions \
      --layer-name rapid-cortex-ffmpeg \
      --region "${AWS_REGION:-us-east-1}" \
      --query 'LayerVersions[0].LayerVersionArn' \
      --output text 2>/dev/null || true
  )"
  if [[ -z "${FFMPEG_LAYER_ARN}" || "${FFMPEG_LAYER_ARN}" == "None" ]]; then
    FFMPEG_LAYER_ARN=""
  fi
fi
if [[ -n "${FFMPEG_LAYER_ARN:-}" && -z "${VISION_DOCKER_BUILD:-}" ]]; then
  export VISION_DOCKER_BUILD=1
fi

echo "═══════════════════════════════════════════════════════"
echo " NexCort iQ SAM backend deployment"
echo "═══════════════════════════════════════════════════════"
echo " Stage:                ${STAGE}"
echo " Stack:                ${STACK_NAME}"
echo " BUILD_WEB_BEFORE_SAM: ${BUILD_WEB_BEFORE_SAM:-0}"
echo " SAM_BUILD_USE_CACHE:  ${SAM_BUILD_USE_CACHE}"
echo " SAM_PARALLEL:          ${SAM_PARALLEL}"
echo " SAM_BUILD_IN_SOURCE:   ${SAM_BUILD_IN_SOURCE}"
echo " SAM_NODE_MODULES_SRC:  ${SAM_NODE_MODULES_SRC}"
echo " VISION_DOCKER_BUILD:   ${VISION_DOCKER_BUILD:-0}"
echo " NODE_OPTIONS:          ${NODE_OPTIONS}"
echo " SAM_BUILD_DIR:         ${SAM_BUILD_DIR:-${ROOT}/.rapid-cortex-sam-build}"
echo "═══════════════════════════════════════════════════════"

# Monorepo packages are not on npm. `rc_prepare_api_vendor_for_sam` runs refresh-api-vendor-packs.sh
# (rebuild shared types → vendor tgz → lockfile integrity), rewrites apps/api to file:vendor-packs/*,
# reinstalls, and rsyncs dist/ so TypeScript and the Lambda bundle match packages/*.
# Do not commit apps/api with vendor-packs paths: npm workspaces + tarball REPLACE can crash npm 10 arborist.
# shellcheck source=scripts/lib/api-vendor-lock.sh
source "${ROOT}/scripts/lib/api-vendor-lock.sh"
# shellcheck source=scripts/lib/prepare-api-vendor-for-sam.sh
source "${ROOT}/scripts/lib/prepare-api-vendor-for-sam.sh"
# shellcheck source=scripts/lib/lambda-deploy-strategy.sh
source "${ROOT}/scripts/lib/lambda-deploy-strategy.sh"
rc_acquire_api_vendor_lock
if [[ "${SKIP_ROOT_NPM_INSTALL:-0}" == "1" ]]; then
  echo "SKIP_ROOT_NPM_INSTALL=1 — using existing workspace node_modules"
else
  npm install
fi
if [[ "${SKIP_SAM_BUILD:-0}" == "1" ]]; then
  echo "SKIP_SAM_BUILD=1 — skipping vendor refresh and API tsc (existing SAM artifacts)"
  REVERT_API_PKG=0
  sam_build_failed=0
else
  if [[ "${SKIP_SAM_VENDOR_PREP:-0}" == "1" ]]; then
    # SKIP_SAM_VENDOR_PREP=1: vendor packs were already refreshed and synced in a prior
    # rc_prepare_api_vendor_for_sam call. apps/api/package.json must already have
    # file:vendor-packs/... deps and apps/api/package.json.pre-sam backup must exist.
    # Use when re-running sam build after a failed/interrupted deploy to avoid the
    # 25–30 min rm+rsync of packages/*/dist into apps/api/node_modules.
    echo "SKIP_SAM_VENDOR_PREP=1 — skipping rc_prepare_api_vendor_for_sam (vendor packs already synced)"
    REVERT_API_PKG=1
  else
    rc_prepare_api_vendor_for_sam
  fi
  npm run build -w rapid-cortex-api
fi
if [[ "${BUILD_WEB_BEFORE_SAM:-0}" == "1" ]]; then
  echo "BUILD_WEB_BEFORE_SAM=1: building rapid-cortex-web (SAM does not consume this artifact)." >&2
  npm run build -w rapid-cortex-web
fi
cd "$ROOT/infra/cognito-post-confirmation" && npm install --no-workspaces && cd "$ROOT"
# SAM CLI may rmtree SAM_BUILD_DIR — default lives under repo root (.rapid-cortex-sam-build, gitignored) so builds do
# not fill macOS /var/folders/$TMPDIR (often tiny when the boot volume is nearly full).
if [[ -n "${SAM_BUILD_DIR:-}" ]]; then
  mkdir -p "${SAM_BUILD_DIR}"
else
  SAM_BUILD_DIR="${ROOT}/.rapid-cortex-sam-build/${STAGE}-$(date +%Y%m%d-%H%M%S)"
  mkdir -p "${SAM_BUILD_DIR}"
fi
echo "SAM build directory: ${SAM_BUILD_DIR}"

# Warn when the filesystem backing SAM_BUILD_DIR is low on space — sam build expands many copies here and can hit
# errno 28 on /private/var/folders/... despite the main repo living on another drive.
SAM_BUILD_MIN_FREE_KIB=$((1536 * 1024))
if [[ -d "${SAM_BUILD_DIR}" ]] && avail_k="$(df -Pk "${SAM_BUILD_DIR}" 2>/dev/null | tail -1 | awk '{ print int($4) }')" && [[ -n "${avail_k}" ]] && [[ "${avail_k}" -lt "${SAM_BUILD_MIN_FREE_KIB}" ]]; then
  echo "========================================================" >&2
  echo "WARN: SAM build filesystem has ~$((avail_k / 1048576)) GiB free (under ~$((SAM_BUILD_MIN_FREE_KIB / 1048576)) GiB heuristic)." >&2
  echo "      sam build may fail with 'No space left on device'. Free space or set SAM_BUILD_DIR on a roomy volume." >&2
  echo "========================================================" >&2
fi
# cp -al cannot hardlink across volumes (repo on USB, SAM_BUILD_DIR on internal SSD).
# Freeze node_modules once onto the build filesystem, then hardlink from that snapshot.
if [[ -n "${SAM_NODE_MODULES_HARDLINK:-}" && -d "${SAM_NODE_MODULES_SRC}" ]]; then
  _src_dev="$(stat -f '%d' "${SAM_NODE_MODULES_SRC}" 2>/dev/null || true)"
  _dst_dev="$(stat -f '%d' "${SAM_BUILD_DIR}" 2>/dev/null || true)"
  if [[ -n "${_src_dev}" && -n "${_dst_dev}" && "${_src_dev}" != "${_dst_dev}" ]]; then
    _freeze="${HOME}/.rapid-cortex-api-node-modules"
    echo "SAM_NODE_MODULES_HARDLINK: freezing ${SAM_NODE_MODULES_SRC} → ${_freeze} (cross-device cp -al is impossible)"
    mkdir -p "${_freeze}"
    rsync -a --delete "${SAM_NODE_MODULES_SRC}/" "${_freeze}/"
    export SAM_NODE_MODULES_SRC="${_freeze}"
  fi
  unset _src_dev _dst_dev _freeze
fi
sam_build_failed=0
# Per-stack packaging strategy (infra/lambda-deploy-strategies.yaml). A global SAM_LEAN_BUILD
# double-bundles or strips deps across the whole tree (2026-11 incident), so it is ignored here.
rc_prepare_full_tree_lambda_build_env
# SAM --cached keys on source hashes, not env. Bust the cache when packaging policy changes so a
# stale lean artifact is never reused for a ZIP_BUNDLED stack.
_RC_PKG_FP="$(cat "${ROOT}/infra/lambda-deploy-strategies.yaml" "${ROOT}/apps/api/Makefile" 2>/dev/null | shasum | awk '{print $1}')"
_RC_PKG_FP_FILE="${HOME}/.rapid-cortex-sam-build/.packaging-fingerprint"
mkdir -p "$(dirname "${_RC_PKG_FP_FILE}")"
_RC_FORCE_NO_CACHE=0
if [[ "$(cat "${_RC_PKG_FP_FILE}" 2>/dev/null || true)" != "${_RC_PKG_FP}" ]]; then
  echo "Lambda packaging policy changed since last build — forcing sam build --no-cached."
  _RC_FORCE_NO_CACHE=1
fi
SAM_BUILD_CLI=(sam build --template-file infra/template.yaml --build-dir "${SAM_BUILD_DIR}")
if [[ "${SAM_BUILD_USE_CACHE}" == "1" && "${_RC_FORCE_NO_CACHE}" != "1" ]]; then
  SAM_BUILD_CLI+=(--cached)
else
  SAM_BUILD_CLI+=(--no-cached)
fi
if [[ "${SAM_PARALLEL}" == "1" ]]; then
  SAM_BUILD_CLI+=(--parallel)
fi
if [[ "${SAM_USE_CONTAINER:-0}" == "1" ]]; then
  SAM_BUILD_CLI+=(--use-container)
fi
if [[ "${SAM_BUILD_IN_SOURCE}" == "1" ]]; then
  SAM_BUILD_CLI+=(--build-in-source)
fi
# SAM CLI writes build.toml under $HOME (not SAM_BUILD_DIR/TMPDIR). Redirect when boot volume is tight.
_ORIG_HOME="${HOME:-}"
if [[ -z "${SAM_CLI_HOME:-}" ]]; then
  if [[ -d "/Volumes/Mac Mini" ]]; then
    SAM_CLI_HOME="/Volumes/Mac Mini/.sam-cli-home"
  else
    SAM_CLI_HOME="${SAM_BUILD_DIR}/.sam-cli-home"
  fi
fi
mkdir -p "${SAM_CLI_HOME}"
# HOME is redirected for SAM CLI; Colima/Docker Desktop sockets are under the real
# user home. Pass DOCKER_HOST explicitly so VISION_DOCKER_BUILD make targets work.
if [[ -z "${DOCKER_HOST:-}" ]]; then
  if [[ -S "${_ORIG_HOME}/.colima/default/docker.sock" ]]; then
    DOCKER_HOST="unix://${_ORIG_HOME}/.colima/default/docker.sock"
  elif [[ -S "${_ORIG_HOME}/.colima/docker.sock" ]]; then
    DOCKER_HOST="unix://${_ORIG_HOME}/.colima/docker.sock"
  elif [[ -S /var/run/docker.sock ]]; then
    DOCKER_HOST="unix:///var/run/docker.sock"
  fi
fi
_SAM_BUILD_ENV=(env HOME="${SAM_CLI_HOME}" SAM_NODE_MODULES_SRC="${SAM_NODE_MODULES_SRC}" VISION_DOCKER_BUILD="${VISION_DOCKER_BUILD:-0}")
if [[ -n "${DOCKER_HOST:-}" ]]; then
  _SAM_BUILD_ENV+=(DOCKER_HOST="${DOCKER_HOST}")
fi
if [[ -n "${_ORIG_HOME}" && -f "${_ORIG_HOME}/.aws/credentials" ]]; then
  _SAM_BUILD_ENV+=(AWS_SHARED_CREDENTIALS_FILE="${_ORIG_HOME}/.aws/credentials")
fi
if [[ -n "${_ORIG_HOME}" && -f "${_ORIG_HOME}/.aws/config" ]]; then
  _SAM_BUILD_ENV+=(AWS_CONFIG_FILE="${_ORIG_HOME}/.aws/config")
fi
if [[ -n "${TMPDIR:-}" ]]; then
  _SAM_BUILD_ENV+=(TMPDIR="${TMPDIR}")
fi
echo "SAM CLI home (build.toml): ${SAM_CLI_HOME}"
if [[ -n "${DOCKER_HOST:-}" ]]; then
  echo "DOCKER_HOST (sam build):  ${DOCKER_HOST}"
fi
if [[ ! -d "${SAM_NODE_MODULES_SRC}" ]]; then
  echo "ERROR: SAM_NODE_MODULES_SRC is missing: ${SAM_NODE_MODULES_SRC}" >&2
  echo "  NodeDepsLayer rsyncs this tree. Run npm install at the repo root." >&2
  exit 1
fi
if [[ "${SKIP_SAM_BUILD:-0}" == "1" ]]; then
  echo "SKIP_SAM_BUILD=1 — using existing ${SAM_BUILD_DIR}"
  [[ -f "${SAM_BUILD_DIR}/template.yaml" ]] || { echo "ERROR: SKIP_SAM_BUILD=1 but ${SAM_BUILD_DIR}/template.yaml is missing" >&2; exit 1; }
else
  "${_SAM_BUILD_ENV[@]}" "${SAM_BUILD_CLI[@]}" || sam_build_failed=$?
fi
unset _ORIG_HOME _SAM_BUILD_ENV
if [[ "$REVERT_API_PKG" -eq 1 ]]; then
  # The .pre-sam backup can disappear on long builds running on external/USB volumes
  # (observed 2026-05-26: 75-min build on Mac Mini USB-attached APFS volume — backup
  # vanished between line 193 cp and the build completing). Don't abort the deploy
  # over a missing backup: package.json may already be in the right shape (e.g. the
  # vendor-pack rewrite is committed to git HEAD), so check git first.
  if [[ -f "${ROOT}/apps/api/package.json.pre-sam" ]]; then
    mv "${ROOT}/apps/api/package.json.pre-sam" "${ROOT}/apps/api/package.json"
  else
    echo "WARN: apps/api/package.json.pre-sam disappeared during build." >&2
    if git -C "${ROOT}" diff --quiet -- apps/api/package.json 2>/dev/null; then
      echo "      Current apps/api/package.json matches git HEAD — proceeding without restore." >&2
    else
      echo "      Restoring apps/api/package.json from git HEAD." >&2
      git -C "${ROOT}" checkout HEAD -- apps/api/package.json || {
        echo "ERROR: git checkout HEAD -- apps/api/package.json failed; aborting." >&2
        exit 1
      }
    fi
  fi
fi
if [[ "$sam_build_failed" -ne 0 ]]; then
  exit "$sam_build_failed"
fi
[[ "${SKIP_SAM_BUILD:-0}" == "1" ]] || printf '%s' "${_RC_PKG_FP}" > "${_RC_PKG_FP_FILE}" 2>/dev/null || true

echo "Template size gate (SAM build dir: ${SAM_BUILD_DIR})..."
RC_SAM_BUILD_DIR="${SAM_BUILD_DIR}" bash "${ROOT}/scripts/infra-template-size-check.sh"

# Phase 3 gate: 250 MB unzipped limit, duplicate deps, jose/JWT smoke, handler imports.
# Aborts BEFORE CloudFormation so an oversize/broken artifact cannot roll the nested tree back.
# Bypass only deliberately: SKIP_LAMBDA_PACKAGE_GATE=1.
echo "==> Lambda package gate (pre-CloudFormation)"
python3 "${ROOT}/scripts/check-lambda-package-limits.py" --build-dir "${SAM_BUILD_DIR}" || {
  echo "Deploy blocked: Lambda package gate failed. See ${SAM_BUILD_DIR}/lambda-readiness-report.md" >&2
  exit 1
}

PARAMS="DeploymentStage=${STAGE} RootDomainName=${ROOT_DOMAIN} ApiSubdomainPrefix=${API_SUBDOMAIN_PREFIX} AppName=${APP_NAME}"
if [[ -n "${DDB_TABLE_PREFIX:-}" ]]; then
  PARAMS="${PARAMS} DynamoTableNamePrefix=${DDB_TABLE_PREFIX}"
fi
if [[ -n "${DDB_BILLING_MODE:-}" ]]; then
  PARAMS="${PARAMS} DynamoBillingMode=${DDB_BILLING_MODE}"
fi
if [[ -n "${DDB_ENABLE_PITR:-}" ]]; then
  PARAMS="${PARAMS} DynamoPointInTimeRecovery=${DDB_ENABLE_PITR}"
fi
if [[ -n "${COGNITO_USER_POOL_NAME:-}" ]]; then
  PARAMS="${PARAMS} CognitoUserPoolName=${COGNITO_USER_POOL_NAME}"
fi
if [[ -n "${COGNITO_APP_CLIENT_NAME:-}" ]]; then
  PARAMS="${PARAMS} CognitoAppClientName=${COGNITO_APP_CLIENT_NAME}"
fi
if [[ -n "${COGNITO_DOMAIN_PREFIX:-}" ]]; then
  PARAMS="${PARAMS} CognitoDomainPrefix=${COGNITO_DOMAIN_PREFIX}"
fi
if [[ -n "${COGNITO_CALLBACK_URLS:-}" ]]; then
  PARAMS="${PARAMS} CognitoCallbackUrls=${COGNITO_CALLBACK_URLS}"
fi
if [[ -n "${COGNITO_LOGOUT_URLS:-}" ]]; then
  PARAMS="${PARAMS} CognitoLogoutUrls=${COGNITO_LOGOUT_URLS}"
fi
if [[ -n "${COGNITO_GENERATE_SECRET:-}" ]]; then
  PARAMS="${PARAMS} CognitoGenerateSecret=${COGNITO_GENERATE_SECRET}"
fi
if [[ -n "${SNS_EMAIL_SUBSCRIPTION:-}" ]]; then
  PARAMS="${PARAMS} SnsEmailSubscription=${SNS_EMAIL_SUBSCRIPTION}"
fi
if [[ -n "${SNS_SMS_TEST_NUMBER:-}" ]]; then
  PARAMS="${PARAMS} SnsSmsSubscription=${SNS_SMS_TEST_NUMBER}"
fi
if [[ -n "${SES_IDENTITY_TYPE:-}" ]]; then
  PARAMS="${PARAMS} SesIdentityType=${SES_IDENTITY_TYPE}"
fi
if [[ -n "${SES_IDENTITY_VALUE:-}" ]]; then
  PARAMS="${PARAMS} SesIdentityValue=${SES_IDENTITY_VALUE}"
fi
if [[ -n "${SES_CONFIGURATION_SET_NAME:-}" ]]; then
  PARAMS="${PARAMS} SesConfigurationSetName=${SES_CONFIGURATION_SET_NAME}"
fi
if [[ -n "$API_DOMAIN_CERT_ARN" ]]; then
  PARAMS="${PARAMS} ApiDomainCertificateArn=${API_DOMAIN_CERT_ARN}"
fi
if [[ -n "$ROUTE53_HOSTED_ZONE_ID" ]]; then
  PARAMS="${PARAMS} Route53HostedZoneId=${ROUTE53_HOSTED_ZONE_ID}"
fi
if [[ -n "${MANAGE_API_DOMAIN_DNS:-}" ]]; then
  PARAMS="${PARAMS} ManageApiDomainDns=${MANAGE_API_DOMAIN_DNS}"
fi
if [[ -n "$APP_CNAME_TARGET" ]]; then
  PARAMS="${PARAMS} AppCnameTarget=${APP_CNAME_TARGET}"
fi
if [[ -n "$ADMIN_CNAME_TARGET" ]]; then
  PARAMS="${PARAMS} AdminCnameTarget=${ADMIN_CNAME_TARGET}"
fi
if [[ -n "$WWW_CNAME_TARGET" ]]; then
  PARAMS="${PARAMS} WwwCnameTarget=${WWW_CNAME_TARGET}"
fi
if [[ -n "$HTTP_API_CORS_ORIGINS" ]]; then
  PARAMS="${PARAMS} HttpApiCorsAllowedOrigins=${HTTP_API_CORS_ORIGINS}"
fi
if [[ -n "${ENABLE_API_WAF:-}" ]]; then
  PARAMS="${PARAMS} EnableApiWaf=${ENABLE_API_WAF}"
fi
if [[ -n "${ENABLE_LIVE_VIDEO_RESOURCES:-}" ]]; then
  PARAMS="${PARAMS} EnableLiveVideoResources=${ENABLE_LIVE_VIDEO_RESOURCES}"
fi
if [[ -n "${WEBRTC_TURN_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} WebrtcTurnSecretArn=${WEBRTC_TURN_SECRET_ARN}"
fi
if [[ -n "${ENABLE_SILENT_TEXT:-}" ]]; then
  PARAMS="${PARAMS} EnableSilentText=${ENABLE_SILENT_TEXT}"
fi
if [[ -n "${ENABLE_PINPOINT:-}" ]]; then
  PARAMS="${PARAMS} EnablePinpoint=${ENABLE_PINPOINT}"
fi
if [[ -n "${APP_PUBLIC_BASE_URL:-}" ]]; then
  PARAMS="${PARAMS} AppPublicBaseUrl=${APP_PUBLIC_BASE_URL}"
fi
# Optional Secrets Manager ARNs — pinned in scripts/env-api-dev.sh, forwarded only when set.
# Unset values leave the SAM defaults (""), which keep the related feature in mock/disabled mode.
if [[ -n "${OPENAI_API_KEY_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} OpenAiApiKeySecretArn=${OPENAI_API_KEY_SECRET_ARN}"
fi
if [[ -n "${ANTHROPIC_API_KEY_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} AnthropicApiKeySecretArn=${ANTHROPIC_API_KEY_SECRET_ARN}"
fi
if [[ -n "${GUEST_ASSIST_SESSION_SECRET:-}" ]]; then
  PARAMS="${PARAMS} GuestAssistSessionSecret=${GUEST_ASSIST_SESSION_SECRET}"
fi
if [[ -n "${RAPID_IQ_HUNTER_API_KEY_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} RapidIqHunterApiKeySecretArn=${RAPID_IQ_HUNTER_API_KEY_SECRET_ARN}"
fi
if [[ -n "${RAPID_IQ_APOLLO_API_KEY_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} RapidIqApolloApiKeySecretArn=${RAPID_IQ_APOLLO_API_KEY_SECRET_ARN}"
fi
if [[ -n "${RAPID_IQ_WATCH_INGEST_API_KEY_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} RapidIqWatchIngestApiKeySecretArn=${RAPID_IQ_WATCH_INGEST_API_KEY_SECRET_ARN}"
fi
if [[ -n "${NEXIQ_SIGNALS_INGEST_API_KEY_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} NexiqSignalsIngestApiKeySecretArn=${NEXIQ_SIGNALS_INGEST_API_KEY_SECRET_ARN}"
fi
# ExistingRapidIqHttpIntegrationId was removed: RapidIqHttpIntegrationV2 (renamed
# logical ID in stack-app-sam-rapid-iq.yaml) handles drift recovery via DeletionPolicy: Retain.
if [[ -n "${ENABLE_NEXIQ_INTEL:-}" ]]; then
  PARAMS="${PARAMS} EnableNexiQIntel=${ENABLE_NEXIQ_INTEL}"
fi
if [[ -n "${NEXIQ_INTEL_BEDROCK_MODEL_ID:-}" ]]; then
  PARAMS="${PARAMS} BedrockModelId=${NEXIQ_INTEL_BEDROCK_MODEL_ID}"
fi
if [[ -n "${NEXIQ_INTEL_QUALIFICATION_THRESHOLD:-}" ]]; then
  PARAMS="${PARAMS} QualificationThreshold=${NEXIQ_INTEL_QUALIFICATION_THRESHOLD}"
fi
if [[ -n "${RMS_VENDOR_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} RmsVendorSecretArn=${RMS_VENDOR_SECRET_ARN}"
fi
if [[ -n "${GOOGLE_APPLICATION_CREDENTIALS_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} GoogleApplicationCredentialsSecretArn=${GOOGLE_APPLICATION_CREDENTIALS_SECRET_ARN}"
fi
if [[ -n "${GOOGLE_CLOUD_PROJECT_ID:-}" ]]; then
  PARAMS="${PARAMS} GoogleCloudProjectId=${GOOGLE_CLOUD_PROJECT_ID}"
fi
if [[ -n "${LANGUAGE_PROVIDER:-}" ]]; then
  PARAMS="${PARAMS} LanguageProvider=${LANGUAGE_PROVIDER}"
fi
if [[ -n "${AZURE_SPEECH_KEY_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} AzureSpeechKeySecretArn=${AZURE_SPEECH_KEY_SECRET_ARN}"
fi
if [[ -n "${AZURE_TRANSLATION_KEY_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} AzureTranslationKeySecretArn=${AZURE_TRANSLATION_KEY_SECRET_ARN}"
fi
if [[ -n "${EXTERNAL_API_JWT_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} ExternalApiJwtSecretArn=${EXTERNAL_API_JWT_SECRET_ARN}"
fi
if [[ -n "${EXTERNAL_API_ENCRYPTION_KEY_ARN:-}" ]]; then
  PARAMS="${PARAMS} ExternalApiEncryptionKeyArn=${EXTERNAL_API_ENCRYPTION_KEY_ARN}"
fi
if [[ -n "${WAF_RATE_LIMIT_5M:-}" ]]; then
  PARAMS="${PARAMS} WafRateLimitPer5Min=${WAF_RATE_LIMIT_5M}"
fi
if [[ -n "${TRANSCRIPT_RETENTION_POLICY_DAYS:-}" ]]; then
  PARAMS="${PARAMS} TranscriptRetentionPolicyDays=${TRANSCRIPT_RETENTION_POLICY_DAYS}"
fi
# CAD write-back: blocked on live until pilot go/no-go + signed agency addendum.
# DeploymentStage=dev is live production (app.rapidcortex.us), not a sandbox.
if [[ "$STAGE" == "prod" || "$STAGE" == "dev" ]] && [[ "${CAD_WRITEBACK_ENABLED:-}" == "true" ]]; then
  echo "ERROR: CAD_WRITEBACK_ENABLED=true is not allowed for ${STAGE} deploys until pilot validation and a signed CAD writeback addendum." >&2
  exit 1
fi
if [[ -n "${CAD_WRITEBACK_ENABLED:-}" ]]; then
  PARAMS="${PARAMS} CadWritebackEnabled=${CAD_WRITEBACK_ENABLED}"
fi
if [[ -n "${OPENAI_WEB_SEARCH_ENABLED:-}" ]]; then
  PARAMS="${PARAMS} OpenAiWebSearchEnabled=${OPENAI_WEB_SEARCH_ENABLED}"
fi
if [[ -n "${CAD_WRITEBACK_REQUIRES_APPROVAL:-}" ]]; then
  PARAMS="${PARAMS} CadWritebackRequiresApproval=${CAD_WRITEBACK_REQUIRES_APPROVAL}"
fi
if [[ -n "${ENABLE_CLOUD_TRAIL:-}" ]]; then
  PARAMS="${PARAMS} EnableCloudTrail=${ENABLE_CLOUD_TRAIL}"
fi
if [[ "${INCLUDE_DATA_LAYER_NESTED_STACK:-true}" == "false" ]]; then
  PARAMS="${PARAMS} IncludeDataLayerNestedStack=false"
  PARAMS="${PARAMS} FlatDataLayerBillingPaymentInstructionsSecretArn=${FLAT_DATA_LAYER_BILLING_PAYMENT_INSTRUCTIONS_SECRET_ARN}"
  PARAMS="${PARAMS} FlatDataLayerBillingSesCredentialsSecretArn=${FLAT_DATA_LAYER_BILLING_SES_CREDENTIALS_SECRET_ARN}"
else
  PARAMS="${PARAMS} IncludeDataLayerNestedStack=true"
fi
if [[ "${INCLUDE_APP_SAM_ALARMS_NESTED_STACK:-true}" == "false" ]]; then
  PARAMS="${PARAMS} IncludeAppSamAlarmsNestedStack=false"
fi
if [[ "${INCLUDE_APP_SAM_TRANSIT_NESTED_STACK:-true}" == "false" ]]; then
  PARAMS="${PARAMS} IncludeAppSamTransitNestedStack=false"
fi
if [[ "${INCLUDE_APP_SAM_BILLING_NESTED_STACK:-true}" == "false" ]]; then
  PARAMS="${PARAMS} IncludeAppSamBillingNestedStack=false"
fi
if [[ "${INCLUDE_APP_SAM_FEATURES_NESTED_STACK:-true}" == "false" ]]; then
  PARAMS="${PARAMS} IncludeAppSamFeaturesNestedStack=false"
fi
# Ghost stack on rapid-cortex-dev: nested stack JWN4SGUYZXYF is DELETE_COMPLETE;
# always pin to false so CloudFormation does not try to UPDATE the ghost resource.
PARAMS="${PARAMS} IncludeAppSamRapidIqPipelineNestedStack=false"
# Orphan Nova/Disconnect Lambdas cleanup (Nov 2026):
# These 3 functions were created manually on Nov 7 before they were added to
# AppSamCallAssistStack2.  They have been DELETED from AWS Lambda; CloudFormation
# now creates and manages them directly.  Do NOT re-add ExistingXxx overrides here.
# If AlreadyExists errors recur, the fix is to delete the orphan from Lambda, not
# to re-add the bypass parameter.
#
# Deleted functions (no longer exist):
#   rapid-cortex-dev-nova-session-start-dev
#   rapid-cortex-dev-nova-session-await-dev
#   rapid-cortex-dev-call-assist-disconnect-dev
if [[ -n "${FEATURES_ACTIVE_AGENCY_IDS:-}" ]]; then
  PARAMS="${PARAMS} FeaturesActiveAgencyIds=${FEATURES_ACTIVE_AGENCY_IDS}"
fi
if [[ -n "${FEATURES_SOCIAL_AGENCY_CONFIGS:-}" ]]; then
  PARAMS="${PARAMS} FeaturesSocialAgencyConfigs=${FEATURES_SOCIAL_AGENCY_CONFIGS}"
fi
if [[ -n "${FEATURES_RING_NEIGHBORS_WEBHOOK_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} FeaturesRingNeighborsWebhookSecretArn=${FEATURES_RING_NEIGHBORS_WEBHOOK_SECRET_ARN}"
fi
if [[ -n "${AGENCY_KMS_KEY_ARN:-}" ]]; then
  PARAMS="${PARAMS} AgencyKMSKeyArn=${AGENCY_KMS_KEY_ARN}"
fi
if [[ "${SIEM_ENABLED:-}" == "true" || "${SIEM_ENABLED:-}" == "1" ]]; then
  PARAMS="${PARAMS} SIEMEnabled=true"
  if [[ -n "${SIEM_ENDPOINT_URL:-}" ]]; then
    PARAMS="${PARAMS} SIEMEndpointUrl=${SIEM_ENDPOINT_URL}"
  fi
fi
# NexiQ nested hashed stack JWN4SGUYZXYF: intel-watch queues / extra ingest Lambdas
# collide with leftover standalone rapid-cortex-dev-AppSamNexiQPipelineStack.
# HTTP routes are gated separately (recreate via SignalHttpIntegrationV3 on live).
PARAMS="${PARAMS} EnableNexiQNewHttpRoutes=${ENABLE_RAPID_IQ_NEW_HTTP_ROUTES:-false}"
PARAMS="${PARAMS} EnableNexiQNestedExpansion=${ENABLE_RAPID_IQ_NESTED_EXPANSION:-false}"
# Watch MCP nested stack — keep false until smoke/security review (mcp.nexcortiq.us).
PARAMS="${PARAMS} EnableMcpWatch=${ENABLE_MCP_WATCH:-false}"
if [[ -n "${MCP_JWT_SIGNING_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} McpJwtSigningSecretArn=${MCP_JWT_SIGNING_SECRET_ARN}"
fi
if [[ -n "${MCP_PUBLIC_BASE_URL:-}" ]]; then
  PARAMS="${PARAMS} McpPublicBaseUrl=${MCP_PUBLIC_BASE_URL}"
fi
if [[ -n "${OUTLOOK_OAUTH_CLIENT_ID:-}" ]]; then
  PARAMS="${PARAMS} OutlookOAuthClientId=${OUTLOOK_OAUTH_CLIENT_ID}"
fi
if [[ -n "${OUTLOOK_OAUTH_CLIENT_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} OutlookOAuthClientSecretArn=${OUTLOOK_OAUTH_CLIENT_SECRET_ARN}"
fi
if [[ -n "${OUTLOOK_OAUTH_REDIRECT_URI:-}" ]]; then
  PARAMS="${PARAMS} OutlookOAuthRedirectUri=${OUTLOOK_OAUTH_REDIRECT_URI}"
fi
if [[ -n "${OUTLOOK_OAUTH_TENANT:-}" ]]; then
  PARAMS="${PARAMS} OutlookOAuthTenant=${OUTLOOK_OAUTH_TENANT}"
fi
if [[ "${OUTLOOK_GRAPH_MOCK:-}" == "true" || "${OUTLOOK_GRAPH_MOCK:-}" == "false" ]]; then
  PARAMS="${PARAMS} OutlookGraphMock=${OUTLOOK_GRAPH_MOCK}"
elif [[ "${OUTLOOK_GRAPH_MOCK:-}" == "1" ]]; then
  PARAMS="${PARAMS} OutlookGraphMock=true"
elif [[ "${OUTLOOK_GRAPH_MOCK:-}" == "0" ]]; then
  PARAMS="${PARAMS} OutlookGraphMock=false"
fi
if [[ -n "${EXISTING_BILLING_PAYMENT_INSTRUCTIONS_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} ExistingBillingPaymentInstructionsSecretArn=${EXISTING_BILLING_PAYMENT_INSTRUCTIONS_SECRET_ARN}"
fi
if [[ -n "${EXISTING_BILLING_SES_CREDENTIALS_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} ExistingBillingSesCredentialsSecretArn=${EXISTING_BILLING_SES_CREDENTIALS_SECRET_ARN}"
fi
if [[ -n "${REUSE_EXISTING_SALES_DATA_RESOURCES:-}" ]]; then
  PARAMS="${PARAMS} ReuseExistingSalesDataResources=${REUSE_EXISTING_SALES_DATA_RESOURCES}"
fi
if [[ -n "${EXISTING_CALL_ASSIST_TABLE_NAME:-}" ]]; then
  PARAMS="${PARAMS} ExistingCallAssistTableName=${EXISTING_CALL_ASSIST_TABLE_NAME}"
fi
if [[ -n "${EXISTING_AGENCY_KEYWORD_TABLE_NAME:-}" ]]; then
  PARAMS="${PARAMS} ExistingAgencyKeywordTableName=${EXISTING_AGENCY_KEYWORD_TABLE_NAME}"
fi
# Only pass ExistingNova*/Disconnect when the Lambda still exists. Empty Key= is invalid
# SAM CLI syntax; omitting the override uses the template default "" → CREATE the function.
# Do not pass stale names after orphans were deleted — Connect*Permission will 404.
if [[ -n "${EXISTING_NOVA_SESSION_START_FUNCTION_NAME:-}" ]]; then
  PARAMS="${PARAMS} ExistingNovaSessionStartFunctionName=${EXISTING_NOVA_SESSION_START_FUNCTION_NAME}"
fi
if [[ -n "${EXISTING_NOVA_SESSION_AWAIT_FUNCTION_NAME:-}" ]]; then
  PARAMS="${PARAMS} ExistingNovaSessionAwaitFunctionName=${EXISTING_NOVA_SESSION_AWAIT_FUNCTION_NAME}"
fi
if [[ -n "${EXISTING_CALL_ASSIST_DISCONNECT_FUNCTION_NAME:-}" ]]; then
  PARAMS="${PARAMS} ExistingCallAssistDisconnectFunctionName=${EXISTING_CALL_ASSIST_DISCONNECT_FUNCTION_NAME}"
fi
if [[ -n "${EXISTING_FIELD_COMMAND_TABLE_NAME:-}" ]]; then
  PARAMS="${PARAMS} ExistingFieldCommandTableName=${EXISTING_FIELD_COMMAND_TABLE_NAME}"
fi
if [[ -n "${EXISTING_NODE_DEPS_LAYER_ARN:-}" ]]; then
  PARAMS="${PARAMS} ExistingNodeDepsLayerArn=${EXISTING_NODE_DEPS_LAYER_ARN}"
fi
if [[ -n "${EXISTING_VISION_CAMERAS_TABLE_NAME:-}" ]]; then
  PARAMS="${PARAMS} ExistingVisionCamerasTableName=${EXISTING_VISION_CAMERAS_TABLE_NAME}"
fi
if [[ -n "${EXISTING_VISION_SESSIONS_TABLE_NAME:-}" ]]; then
  PARAMS="${PARAMS} ExistingVisionSessionsTableName=${EXISTING_VISION_SESSIONS_TABLE_NAME}"
fi
if [[ -n "${EXISTING_VISION_OBSERVATIONS_TABLE_NAME:-}" ]]; then
  PARAMS="${PARAMS} ExistingVisionObservationsTableName=${EXISTING_VISION_OBSERVATIONS_TABLE_NAME}"
fi
if [[ -n "${EXISTING_VISION_OWNER_CONSENT_TABLE_NAME:-}" ]]; then
  PARAMS="${PARAMS} ExistingVisionOwnerConsentTableName=${EXISTING_VISION_OWNER_CONSENT_TABLE_NAME}"
fi
if [[ -n "${EXISTING_VISION_TRANSCRIPTS_TABLE_NAME:-}" ]]; then
  PARAMS="${PARAMS} ExistingVisionTranscriptsTableName=${EXISTING_VISION_TRANSCRIPTS_TABLE_NAME}"
fi
if [[ -n "${EXISTING_VISION_ARTIFACTS_BUCKET_NAME:-}" ]]; then
  PARAMS="${PARAMS} ExistingVisionArtifactsBucketName=${EXISTING_VISION_ARTIFACTS_BUCKET_NAME}"
fi
if [[ -n "${EXISTING_VISION_EVENTS_TABLE_NAME:-}" ]]; then
  PARAMS="${PARAMS} ExistingVisionEventsTableName=${EXISTING_VISION_EVENTS_TABLE_NAME}"
fi
if [[ -n "${EXISTING_VERTICAL_ALERTS_TABLE_NAME:-}" ]]; then
  PARAMS="${PARAMS} ExistingVerticalAlertsTableName=${EXISTING_VERTICAL_ALERTS_TABLE_NAME}"
fi
if [[ -n "${EXISTING_FOURWINDS_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} ExistingFourWindsSecretArn=${EXISTING_FOURWINDS_SECRET_ARN}"
fi
PARAMS="${PARAMS} FourWindsMock=${FOURWINDS_MOCK:-true}"
if [[ -n "${EXISTING_CLERY_ACT_TABLE_NAME:-}" ]]; then
  PARAMS="${PARAMS} ExistingCleryActTableName=${EXISTING_CLERY_ACT_TABLE_NAME}"
fi
if [[ -n "${EXISTING_PHYSICAL_SECURITY_TABLE_NAME:-}" ]]; then
  PARAMS="${PARAMS} ExistingPhysicalSecurityTableName=${EXISTING_PHYSICAL_SECURITY_TABLE_NAME}"
fi
if [[ -n "${EXISTING_TRANSLATE_SESSIONS_TABLE_NAME:-}" ]]; then
  PARAMS="${PARAMS} ExistingTranslateSessionsTableName=${EXISTING_TRANSLATE_SESSIONS_TABLE_NAME}"
fi
if [[ -n "${EXISTING_TRANSLATE_SEGMENTS_TABLE_NAME:-}" ]]; then
  PARAMS="${PARAMS} ExistingTranslateSegmentsTableName=${EXISTING_TRANSLATE_SEGMENTS_TABLE_NAME}"
fi
if [[ -n "${EXISTING_TRANSLATE_CONNECTIONS_TABLE_NAME:-}" ]]; then
  PARAMS="${PARAMS} ExistingTranslateConnectionsTableName=${EXISTING_TRANSLATE_CONNECTIONS_TABLE_NAME}"
fi
if [[ -n "${EXISTING_TRANSLATE_AUDIO_BUCKET_NAME:-}" ]]; then
  PARAMS="${PARAMS} ExistingTranslateAudioBucketName=${EXISTING_TRANSLATE_AUDIO_BUCKET_NAME}"
fi
if [[ -n "${EXISTING_TRANSLATE_WS_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} ExistingTranslateWsSecretArn=${EXISTING_TRANSLATE_WS_SECRET_ARN}"
fi
# Hex only — --parameter-overrides ${PARAMS} is word-split. Never call
# secretsmanager:GetRandomPassword (deploy IAM deny).
if [[ -z "${TRANSLATE_WS_SIGNING_SECRET:-}" ]]; then
  TRANSLATE_WS_SIGNING_SECRET="$(openssl rand -hex 32)"
  echo "Generated TRANSLATE_WS_SIGNING_SECRET for this deploy (value not printed)." >&2
fi
if [[ -z "${TRANSIT_CAMERA_PRODUCER_KEY:-}" ]]; then
  TRANSIT_CAMERA_PRODUCER_KEY="$(openssl rand -hex 32)"
  echo "Generated TRANSIT_CAMERA_PRODUCER_KEY for this deploy (value not printed)." >&2
fi
PARAMS="${PARAMS} TranslateWsSigningSecret=${TRANSLATE_WS_SIGNING_SECRET}"
if [[ -z "${ASL_PUBLIC_TOKEN_SIGNING_SECRET:-}" ]]; then
  ASL_PUBLIC_TOKEN_SIGNING_SECRET="$(openssl rand -hex 32)"
  echo "Generated ASL_PUBLIC_TOKEN_SIGNING_SECRET for this deploy (value not printed)." >&2
fi
PARAMS="${PARAMS} AslPublicTokenSigningSecret=${ASL_PUBLIC_TOKEN_SIGNING_SECRET}"
if [[ -n "${EXISTING_ASL_TABLE_NAME:-}" ]]; then
  PARAMS="${PARAMS} ExistingAslTableName=${EXISTING_ASL_TABLE_NAME}"
fi
if [[ -n "${EXISTING_ASL_MEDIA_BUCKET_NAME:-}" ]]; then
  PARAMS="${PARAMS} ExistingAslMediaBucketName=${EXISTING_ASL_MEDIA_BUCKET_NAME}"
fi
if [[ -n "${EXISTING_ASL_PUBLIC_TOKEN_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} ExistingAslPublicTokenSecretArn=${EXISTING_ASL_PUBLIC_TOKEN_SECRET_ARN}"
fi
if [[ -n "${SIGN_SPEAK_V1_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} SignSpeakV1SecretArn=${SIGN_SPEAK_V1_SECRET_ARN}"
fi
if [[ -n "${SIGN_SPEAK_LEGACY_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} SignSpeakLegacySecretArn=${SIGN_SPEAK_LEGACY_SECRET_ARN}"
fi
if [[ -n "${SORENSON_VRI_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} SorensonVriSecretArn=${SORENSON_VRI_SECRET_ARN}"
fi
if [[ -n "${SORENSON_WEBHOOK_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} SorensonWebhookSecretArn=${SORENSON_WEBHOOK_SECRET_ARN}"
fi
PARAMS="${PARAMS} TransitCameraProducerKey=${TRANSIT_CAMERA_PRODUCER_KEY}"
if [[ -n "${EXISTING_TRANSIT_CAMERA_PRODUCER_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} ExistingTransitCameraProducerSecretArn=${EXISTING_TRANSIT_CAMERA_PRODUCER_SECRET_ARN}"
fi
if [[ "${REUSE_EXISTING_TRANSIT_TABLES:-}" == "true" ]]; then
  PARAMS="${PARAMS} ReuseExistingTransitTables=true"
fi
if [[ "${REUSE_EXISTING_CAD_CONNECTOR_TABLES:-}" == "true" ]]; then
  PARAMS="${PARAMS} ReuseExistingCadConnectorTables=true"
fi
if [[ "${REUSE_EXISTING_LOCATION_ALS:-}" == "true" ]]; then
  PARAMS="${PARAMS} ReuseExistingLocationAls=true"
fi
if [[ "${REUSE_EXISTING_CAD_BRIDGE_RETAINED_TABLES:-}" == "true" ]]; then
  PARAMS="${PARAMS} ReuseExistingCadBridgeRetainedTables=true"
fi
if [[ -n "${AWS_SMS_POOL_ID:-}" ]]; then
  PARAMS="${PARAMS} AwsSmsPoolId=${AWS_SMS_POOL_ID}"
fi
if [[ -n "${AWS_SMS_CONFIGURATION_SET_NAME:-}" ]]; then
  PARAMS="${PARAMS} AwsSmsConfigurationSetName=${AWS_SMS_CONFIGURATION_SET_NAME}"
fi
if [[ "${USE_CAD_BRIDGE_VPC}" == "1" ]]; then
  if [[ -z "${CAD_BRIDGE_VPC_ID:-}" || -z "${CAD_BRIDGE_VPC_SUBNET_IDS:-}" || -z "${CAD_BRIDGE_VPC_SECURITY_GROUP_ID:-}" ]]; then
    echo "ERROR: --vpc requires CAD_BRIDGE_VPC_ID, CAD_BRIDGE_VPC_SUBNET_IDS, and CAD_BRIDGE_VPC_SECURITY_GROUP_ID." >&2
    exit 1
  fi
fi
if [[ -n "${CAD_BRIDGE_VPC_ID:-}" ]]; then
  PARAMS="${PARAMS} CadBridgeVpcId=${CAD_BRIDGE_VPC_ID}"
fi
if [[ -n "${CAD_BRIDGE_VPC_SUBNET_IDS:-}" ]]; then
  PARAMS="${PARAMS} CadBridgeVpcSubnetIds=${CAD_BRIDGE_VPC_SUBNET_IDS}"
fi
if [[ -n "${CAD_BRIDGE_VPC_SECURITY_GROUP_ID:-}" ]]; then
  PARAMS="${PARAMS} CadBridgeVpcSecurityGroupId=${CAD_BRIDGE_VPC_SECURITY_GROUP_ID}"
fi
if [[ -n "${ENABLE_RAPID_VISION_NEST:-}" ]]; then
  PARAMS="${PARAMS} EnableRapidVisionNest=${ENABLE_RAPID_VISION_NEST}"
fi
if [[ -z "${FFMPEG_LAYER_ARN:-}" ]]; then
  # Prefer the in-account rapid-cortex-ffmpeg layer so Vision live captions get ffmpeg.
  FFMPEG_LAYER_ARN="$(
    aws lambda list-layer-versions \
      --layer-name rapid-cortex-ffmpeg \
      --region "${AWS_REGION:-us-east-1}" \
      --query 'LayerVersions[0].LayerVersionArn' \
      --output text 2>/dev/null || true
  )"
  if [[ -z "${FFMPEG_LAYER_ARN}" || "${FFMPEG_LAYER_ARN}" == "None" ]]; then
    FFMPEG_LAYER_ARN=""
    echo "WARN: No rapid-cortex-ffmpeg layer found. Vision transcript stays on mock until you run scripts/publish-ffmpeg-layer.sh" >&2
  else
    echo "Using ffmpeg layer: ${FFMPEG_LAYER_ARN}" >&2
  fi
fi
if [[ -n "${FFMPEG_LAYER_ARN:-}" ]]; then
  PARAMS="${PARAMS} FfmpegLayerArn=${FFMPEG_LAYER_ARN}"
fi
if [[ -n "${CALL_ASSIST_CONNECT_WEBHOOK_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} CallAssistConnectWebhookSecretArn=${CALL_ASSIST_CONNECT_WEBHOOK_SECRET_ARN}"
fi
if [[ -n "${BLUELIGHT_API_KEY_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} BlueLightApiKeySecretArn=${BLUELIGHT_API_KEY_SECRET_ARN}"
fi

# Call Assist live Lex/Connect provisioning — resolve from Lex stack + Connect when unset.
LEX_STACK_NAME="${LEX_STACK_NAME:-${APP_NAME:-rapid-cortex}-lex-${STAGE}}"
if [[ -z "${CALL_ASSIST_LEX_BOT_ROLE_ARN:-}" ]]; then
  CALL_ASSIST_LEX_BOT_ROLE_ARN="$(
    aws cloudformation describe-stacks \
      --stack-name "${LEX_STACK_NAME}" \
      --region "${AWS_REGION:-us-east-1}" \
      --query 'Stacks[0].Outputs[?OutputKey==`LexServiceRoleArn`].OutputValue' \
      --output text 2>/dev/null || true
  )"
  if [[ "${CALL_ASSIST_LEX_BOT_ROLE_ARN}" == "None" ]]; then
    CALL_ASSIST_LEX_BOT_ROLE_ARN=""
  fi
fi
# Fallback: stack-lex RoleName is ${APP_NAME}-lex-service-role-${STAGE} (output may be missing until Lex redeploy).
if [[ -z "${CALL_ASSIST_LEX_BOT_ROLE_ARN:-}" ]]; then
  _ca_account="$(aws sts get-caller-identity --query Account --output text 2>/dev/null || true)"
  if [[ -n "${_ca_account}" ]]; then
    _ca_role_name="${APP_NAME:-rapid-cortex}-lex-service-role-${STAGE}"
    if aws iam get-role --role-name "${_ca_role_name}" >/dev/null 2>&1; then
      CALL_ASSIST_LEX_BOT_ROLE_ARN="arn:aws:iam::${_ca_account}:role/${_ca_role_name}"
    fi
  fi
  unset _ca_role_name
fi
if [[ -z "${CALL_ASSIST_FULFILLMENT_LAMBDA_ARN:-}" ]]; then
  CALL_ASSIST_FULFILLMENT_LAMBDA_ARN="$(
    aws cloudformation describe-stacks \
      --stack-name "${LEX_STACK_NAME}" \
      --region "${AWS_REGION:-us-east-1}" \
      --query 'Stacks[0].Outputs[?OutputKey==`FulfillmentHookFunctionArn`].OutputValue' \
      --output text 2>/dev/null || true
  )"
  if [[ "${CALL_ASSIST_FULFILLMENT_LAMBDA_ARN}" == "None" ]]; then
    CALL_ASSIST_FULFILLMENT_LAMBDA_ARN=""
  fi
fi
if [[ -z "${CALL_ASSIST_LEX_BOT_ID:-}" ]]; then
  CALL_ASSIST_LEX_BOT_ID="$(
    aws cloudformation describe-stacks \
      --stack-name "${LEX_STACK_NAME}" \
      --region "${AWS_REGION:-us-east-1}" \
      --query 'Stacks[0].Outputs[?OutputKey==`BotId`].OutputValue' \
      --output text 2>/dev/null || true
  )"
  if [[ "${CALL_ASSIST_LEX_BOT_ID}" == "None" ]]; then
    CALL_ASSIST_LEX_BOT_ID=""
  fi
fi
if [[ -z "${CALL_ASSIST_LEX_BOT_ALIAS_ID:-}" ]]; then
  CALL_ASSIST_LEX_BOT_ALIAS_ID="$(
    aws cloudformation describe-stacks \
      --stack-name "${LEX_STACK_NAME}" \
      --region "${AWS_REGION:-us-east-1}" \
      --query 'Stacks[0].Outputs[?OutputKey==`BotAliasId`].OutputValue' \
      --output text 2>/dev/null || true
  )"
  if [[ "${CALL_ASSIST_LEX_BOT_ALIAS_ID}" == "None" ]]; then
    CALL_ASSIST_LEX_BOT_ALIAS_ID=""
  fi
fi
CONNECT_INSTANCE_ID="${CONNECT_INSTANCE_ID:-20772ba7-98e6-4afd-94cc-19e03c0619df}"
if [[ -z "${CALL_ASSIST_PRIMARY_QUEUE_ARN:-}" || -z "${CALL_ASSIST_EMERGENCY_QUEUE_ARN:-}" ]]; then
  _ca_account="$(aws sts get-caller-identity --query Account --output text 2>/dev/null || true)"
  _ca_region="${AWS_REGION:-us-east-1}"
  if [[ -n "${_ca_account}" && -n "${CONNECT_INSTANCE_ID}" ]]; then
    if [[ -z "${CALL_ASSIST_PRIMARY_QUEUE_ARN:-}" ]]; then
      _ca_q="$(
        aws connect list-queues --instance-id "${CONNECT_INSTANCE_ID}" --queue-types STANDARD \
          --region "${_ca_region}" \
          --query "QueueSummaryList[?Name==\`Demo Dispatcher\`].Id | [0]" \
          --output text 2>/dev/null || true
      )"
      if [[ -n "${_ca_q}" && "${_ca_q}" != "None" ]]; then
        CALL_ASSIST_PRIMARY_QUEUE_ARN="arn:aws:connect:${_ca_region}:${_ca_account}:instance/${CONNECT_INSTANCE_ID}/queue/${_ca_q}"
      fi
    fi
    if [[ -z "${CALL_ASSIST_EMERGENCY_QUEUE_ARN:-}" ]]; then
      _ca_eq="$(
        aws connect list-queues --instance-id "${CONNECT_INSTANCE_ID}" --queue-types STANDARD \
          --region "${_ca_region}" \
          --query "QueueSummaryList[?Name==\`Call Assist Emergency\`].Id | [0]" \
          --output text 2>/dev/null || true
      )"
      if [[ -n "${_ca_eq}" && "${_ca_eq}" != "None" ]]; then
        CALL_ASSIST_EMERGENCY_QUEUE_ARN="arn:aws:connect:${_ca_region}:${_ca_account}:instance/${CONNECT_INSTANCE_ID}/queue/${_ca_eq}"
      fi
    fi
  fi
  unset _ca_account _ca_region _ca_q _ca_eq
fi
if [[ -n "${CALL_ASSIST_LEX_BOT_ROLE_ARN:-}" ]]; then
  PARAMS="${PARAMS} CallAssistLexBotRoleArn=${CALL_ASSIST_LEX_BOT_ROLE_ARN}"
  echo "Call Assist Lex bot role: ${CALL_ASSIST_LEX_BOT_ROLE_ARN}" >&2
else
  echo "WARN: CallAssistLexBotRoleArn unset (deploy Lex stack or export CALL_ASSIST_LEX_BOT_ROLE_ARN). Live CreateBot will fail until set." >&2
fi
if [[ -n "${CALL_ASSIST_PRIMARY_QUEUE_ARN:-}" ]]; then
  PARAMS="${PARAMS} CallAssistPrimaryQueueArn=${CALL_ASSIST_PRIMARY_QUEUE_ARN}"
fi
if [[ -n "${CALL_ASSIST_EMERGENCY_QUEUE_ARN:-}" ]]; then
  PARAMS="${PARAMS} CallAssistEmergencyQueueArn=${CALL_ASSIST_EMERGENCY_QUEUE_ARN}"
fi
if [[ -z "${CALL_ASSIST_PRIMARY_QUEUE_ARN:-}" || -z "${CALL_ASSIST_EMERGENCY_QUEUE_ARN:-}" ]]; then
  echo "WARN: Call Assist Connect queue ARNs incomplete. Run scripts/configure-call-assist-connect.sh or export CALL_ASSIST_PRIMARY_QUEUE_ARN / CALL_ASSIST_EMERGENCY_QUEUE_ARN." >&2
fi
# Live TransferContact / StartOutboundVoiceContact — fail soft with WARN when unset (Lambdas still deploy).
if [[ -n "${CONNECT_INSTANCE_ID:-}" ]]; then
  PARAMS="${PARAMS} ConnectInstanceId=${CONNECT_INSTANCE_ID}"
fi
if [[ -n "${CALL_ASSIST_CONTACT_FLOW_ID:-}" ]]; then
  PARAMS="${PARAMS} CallAssistContactFlowId=${CALL_ASSIST_CONTACT_FLOW_ID}"
fi
if [[ -n "${CALL_ASSIST_OUTBOUND_CALLER_ID:-}" ]]; then
  PARAMS="${PARAMS} CallAssistOutboundCallerId=${CALL_ASSIST_OUTBOUND_CALLER_ID}"
fi
if [[ -n "${CALL_ASSIST_LEX_BOT_ID:-}" ]]; then
  PARAMS="${PARAMS} CallAssistLexBotId=${CALL_ASSIST_LEX_BOT_ID}"
fi
if [[ -n "${CALL_ASSIST_LEX_BOT_ALIAS_ID:-}" ]]; then
  PARAMS="${PARAMS} CallAssistLexBotAliasId=${CALL_ASSIST_LEX_BOT_ALIAS_ID}"
fi
if [[ -n "${CALL_ASSIST_SMS_ORIGINATION_NUMBER:-}" ]]; then
  PARAMS="${PARAMS} CallAssistSmsOriginationNumber=${CALL_ASSIST_SMS_ORIGINATION_NUMBER}"
fi
if [[ -n "${CALL_ASSIST_SMS_DEFAULT_AGENCY_ID:-}" ]]; then
  PARAMS="${PARAMS} CallAssistSmsDefaultAgencyId=${CALL_ASSIST_SMS_DEFAULT_AGENCY_ID}"
fi
if [[ -z "${CONNECT_INSTANCE_ID:-}" || -z "${CALL_ASSIST_CONTACT_FLOW_ID:-}" ]]; then
  echo "WARN: Call Assist live telephony incomplete (CONNECT_INSTANCE_ID / CALL_ASSIST_CONTACT_FLOW_ID). Console force-transfer stays advisory until set." >&2
fi
if [[ -n "${CALL_ASSIST_FULFILLMENT_LAMBDA_ARN:-}" ]]; then
  PARAMS="${PARAMS} CallAssistFulfillmentLambdaArn=${CALL_ASSIST_FULFILLMENT_LAMBDA_ARN}"
fi
if [[ -n "${CALL_ASSIST_RAPIDSOS_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} CallAssistRapidSosSecretArn=${CALL_ASSIST_RAPIDSOS_SECRET_ARN}"
fi
# Call Assist CAD push stays fail-closed unless explicitly enabled AFTER CAD writeback addendum.
if [[ "${ENABLE_CALL_ASSIST_CAD_PUSH:-}" == "true" || "${ENABLE_CALL_ASSIST_CAD_PUSH:-}" == "1" ]]; then
  if [[ "${CAD_WRITEBACK_ENABLED:-}" != "true" && "${CAD_WRITEBACK_ENABLED:-}" != "1" ]]; then
    echo "ERROR: ENABLE_CALL_ASSIST_CAD_PUSH requires CAD_WRITEBACK_ENABLED=true (dual fail-closed). Refusing deploy." >&2
    exit 1
  fi
  if [[ "$STAGE" == "prod" || "$STAGE" == "dev" ]]; then
    echo "ERROR: ENABLE_CALL_ASSIST_CAD_PUSH is not allowed on ${STAGE} until pilot CAD writeback criteria are met." >&2
    exit 1
  fi
fi

PARAMS="${PARAMS} WyzeEnabled=${WYZE_ENABLED:-false}"
if [[ -n "${WYZE_API_KEYS_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} WyzeApiKeysSecretArn=${WYZE_API_KEYS_SECRET_ARN}"
fi
if [[ -z "${NEST_CONSENT_HMAC_SECRET:-}" ]]; then
  NEST_CONSENT_HMAC_SECRET="$(openssl rand -hex 32)"
  echo "Generated NEST_CONSENT_HMAC_SECRET for this deploy (value not printed)." >&2
fi
PARAMS="${PARAMS} NestConsentHmacSecretValue=${NEST_CONSENT_HMAC_SECRET}"
if [[ -n "${EXISTING_NEST_CONSENT_HMAC_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} ExistingNestConsentHmacSecretArn=${EXISTING_NEST_CONSENT_HMAC_SECRET_ARN}"
fi
if [[ -n "${EXISTING_NEST_TOKENS_TABLE_NAME:-}" ]]; then
  PARAMS="${PARAMS} ExistingNestTokensTableName=${EXISTING_NEST_TOKENS_TABLE_NAME}"
fi
if [[ -n "${EXISTING_NEST_CONSENT_TABLE_NAME:-}" ]]; then
  PARAMS="${PARAMS} ExistingNestConsentTableName=${EXISTING_NEST_CONSENT_TABLE_NAME}"
fi
if [[ -n "${EXISTING_NEST_CITIZEN_ACCOUNTS_TABLE_NAME:-}" ]]; then
  PARAMS="${PARAMS} ExistingNestCitizenAccountsTableName=${EXISTING_NEST_CITIZEN_ACCOUNTS_TABLE_NAME}"
fi
if [[ -n "${NEST_RC_OAUTH_SECRET_ARN:-}" ]]; then
  PARAMS="${PARAMS} NestRcOauthSecretArn=${NEST_RC_OAUTH_SECRET_ARN}"
fi
if [[ -n "${PilotTestFeaturesEnabled:-}" ]]; then
  PARAMS="${PARAMS} PilotTestFeaturesEnabled=${PilotTestFeaturesEnabled}"
fi

DEPLOY_CHANGESET_SUFFIX=()
if [[ "${CHANGESET_ONLY}" -eq 1 ]]; then
  DEPLOY_CHANGESET_SUFFIX+=(--no-execute-changeset)
  echo "Change set mode: creating change set without execution (--no-execute-changeset). Review then deploy again without flag to execute." >&2
fi

# set -u: always expand suffix array safely (empty suffix is valid).
set +u
DEPLOY_SUFFIX=( "${DEPLOY_CHANGESET_SUFFIX[@]}" )
set -u

rapid_cortex_print_deploy_failure_reason() {
  echo "" >&2
  echo "════════════════════════════════════════════════════════════════" >&2
  echo " SAM deploy failed — CloudFormation diagnostics" >&2
  echo " Stack: ${STACK_NAME}" >&2
  echo "════════════════════════════════════════════════════════════════" >&2
  if [[ "${SKIP_CFN_DIAG_ON_DEPLOY_FAIL:-0}" == "1" ]]; then
    echo "SKIP_CFN_DIAG_ON_DEPLOY_FAIL=1 → skipping aws describe-* (sam output above may still explain the failure)." >&2
    return 0
  fi
  if ! command -v aws >/dev/null 2>&1; then
    echo "WARN: aws CLI not on PATH — cannot fetch stack failure details automatically." >&2
    return 0
  fi
  local status="" reason=""
  status="$(aws cloudformation describe-stacks --stack-name "${STACK_NAME}" --query 'Stacks[0].StackStatus' --output text 2>/dev/null || echo "")"
  reason="$(aws cloudformation describe-stacks --stack-name "${STACK_NAME}" --query 'Stacks[0].StackStatusReason' --output text 2>/dev/null || echo "")"
  if [[ -z "${status}" || "${status}" == "None" ]]; then
    echo "WARN: Could not describe stack '${STACK_NAME}' (wrong account/region/name or IAM)." >&2
    return 0
  fi
  echo " Root StackStatus: ${status}" >&2
  if [[ -n "${reason:-}" && "${reason}" != "None" ]]; then
    echo " Root StackStatusReason:" >&2
    echo "${reason}" >&2
  fi
  echo "" >&2
  echo "--- Resources in *_FAILED states (root stack) ---" >&2
  aws cloudformation describe-stack-resources --stack-name "${STACK_NAME}" \
    --query "StackResources[?contains(ResourceStatus, 'FAILED')].[LogicalResourceId,ResourceStatus,ResourceType,PhysicalResourceId]" \
    --output table 2>&2 || echo "(describe-stack-resources failed)" >&2
  echo "" >&2
  echo "--- Recent resource FAILURE events on root stack (filtered from last 80 events) ---" >&2
  aws cloudformation describe-stack-events --stack-name "${STACK_NAME}" --max-items 80 \
    --query "StackEvents[?contains(ResourceStatus, 'FAILED')].[Timestamp,LogicalResourceId,ResourceStatus,ResourceStatusReason]" \
    --output table 2>&2 || echo "(describe-stack-events on root failed)" >&2

  local failed_nested=""
  failed_nested="$(aws cloudformation describe-stack-resources --stack-name "${STACK_NAME}" \
    --query "StackResources[?ResourceType=='AWS::CloudFormation::Stack' && contains(ResourceStatus, 'FAILED')].PhysicalResourceId" \
    --output text 2>/dev/null || true)"
  if [[ -n "$(echo "${failed_nested}" | tr -d '[:space:]')" ]]; then
    echo "" >&2
    echo "--- Nested stacks in *_FAILED (failure events per nested stack) ---" >&2
    local pid=""
    for pid in ${failed_nested}; do
      [[ -z "${pid}" || "${pid}" == "None" ]] && continue
      echo "" >&2
      echo " Nested stack PhysicalResourceId: ${pid}" >&2
      aws cloudformation describe-stack-events --stack-name "${pid}" --max-items 60 \
        --query "StackEvents[?contains(ResourceStatus, 'FAILED')].[Timestamp,LogicalResourceId,ResourceStatus,ResourceStatusReason]" \
        --output table 2>&2 || echo "(describe-stack-events on nested stack failed)" >&2
    done
  fi
  echo "" >&2
  echo "Tip: full event history in console or: aws cloudformation describe-stack-events --stack-name '${STACK_NAME}'" >&2
  echo "Cognito group drift (AlreadyExists / rename): ./scripts/reconcile-cognito-groups-cfn-import.sh ${STAGE}" >&2
}

# P0 gates. Unit isolation always runs. Live isolation needs JWTs because the
# pool requires TOTP, so USER_PASSWORD_AUTH cannot mint a token by itself.
echo "==> P0 cross-tenant isolation (unit)"
npx vitest run apps/api/src/__tests__/security/cross-tenant-isolation.test.ts --reporter=dot

echo "==> P0 cross-tenant isolation (live)"
if [[ -n "${AGENCY_A_JWT:-}" && -n "${AGENCY_B_JWT:-}" && -n "${API_URL:-}" ]]; then
  npx tsx scripts/cross-agency-isolation-test.ts
elif [[ -n "${RC_TEST_PASSWORD:-}" ]]; then
  bash scripts/run-cross-agency-isolation-test.sh
elif [[ "${ALLOW_DEPLOY_WITHOUT_P0_LIVE:-0}" == "1" ]]; then
  echo "WARN: ALLOW_DEPLOY_WITHOUT_P0_LIVE=1 — skipping live cross-tenant JWT check (unit isolation already ran)." >&2
else
  echo "P0 blocked: export API_URL, AGENCY_A_JWT, and AGENCY_B_JWT (MFA tokens)." >&2
  echo "Password auth cannot complete while MfaConfiguration is ON." >&2
  echo "Or set ALLOW_DEPLOY_WITHOUT_P0_LIVE=1 to continue after unit isolation only." >&2
  exit 1
fi

echo "==> P0 mock flags and go/no-go"
CHECK_DEPLOY_ENV=1 python3 scripts/check-prod-mock-flags.py
if [[ "${SKIP_GO_NO_GO_P0:-0}" == "1" ]]; then
  echo "WARN: SKIP_GO_NO_GO_P0=1 — skipping check-go-no-go-p0.py (restore/rollback drill artifacts)." >&2
else
  python3 scripts/check-go-no-go-p0.py
fi

# Phase 6 (2026-11-17): Nested stack removal guard.
# Diffs template.yaml against deployed root stack to catch accidental stack deletions.
# To bypass: set CONFIRM_STACK_REMOVALS=1 or pass --confirm-stack-removals flag.
if [[ "${SKIP_STACK_REMOVAL_CHECK:-0}" != "1" ]]; then
  _removal_check_flag=""
  [[ "${CONFIRM_STACK_REMOVALS:-0}" == "1" ]] && _removal_check_flag="--confirm-stack-removals"
  bash "${ROOT}/scripts/check-stack-removals.sh" ${_removal_check_flag} "${STAGE}" || {
    echo "" >&2
    echo "Deploy blocked: nested stack removals detected." >&2
    echo "Set CONFIRM_STACK_REMOVALS=1 to proceed, or fix template.yaml." >&2
    exit 1
  }
fi

# SAM_DISABLE_ROLLBACK=1 keeps failed stacks for inspection (blocks replacement updates on Cognito groups, etc.).
DEPLOY_EXTRA_ARGS=()
if [[ "${SAM_DISABLE_ROLLBACK:-0}" == "1" ]]; then
  DEPLOY_EXTRA_ARGS+=(--disable-rollback)
fi

SAM_DEPLOY_EXIT=0
sam deploy \
  --template-file "${SAM_BUILD_DIR}/template.yaml" \
  --stack-name "${STACK_NAME}" \
  --capabilities CAPABILITY_IAM CAPABILITY_NAMED_IAM CAPABILITY_AUTO_EXPAND \
  --resolve-s3 \
  --no-confirm-changeset \
  --no-fail-on-empty-changeset \
  --parameter-overrides ${PARAMS} \
  ${DEPLOY_EXTRA_ARGS[@]+"${DEPLOY_EXTRA_ARGS[@]}"} \
  ${DEPLOY_SUFFIX[@]+"${DEPLOY_SUFFIX[@]}"} \
  || SAM_DEPLOY_EXIT=$?

if [[ "${SAM_DEPLOY_EXIT}" -ne 0 ]]; then
  rapid_cortex_print_deploy_failure_reason
  exit "${SAM_DEPLOY_EXIT}"
fi

echo ""
echo "✅ SAM deploy finished (stack: ${STACK_NAME})."

# Phase 7 (2026-11-17): Post-deploy health check. Reports any stacks NOT in UPDATE_COMPLETE.
# Skippable with SKIP_POST_DEPLOY_HEALTH_CHECK=1 (useful in CI where the check is redundant).
if [[ "${SKIP_POST_DEPLOY_HEALTH_CHECK:-0}" != "1" ]] && [[ -f "${ROOT}/scripts/stack-health-check.sh" ]]; then
  echo ""
  echo "==> Post-deploy stack health check"
  bash "${ROOT}/scripts/stack-health-check.sh" "${STAGE}" || true  # never fail the deploy on health check
fi

# Permanent CAD inbound path: dedicated bus + CadSessionOpen rules on nexcortiq.cad
# (kept as sidecar stacks to avoid AlreadyExists when nesting the bus under the parent).
if [[ "${SKIP_CAD_INBOUND_DEPLOY:-0}" != "1" ]]; then
  echo "==> CAD inbound EventBridge (nexcortiq.cad + CadSessionOpen)"
  bash "${ROOT}/scripts/deploy-cad-inbound.sh" "${STAGE}"
else
  echo "SKIP_CAD_INBOUND_DEPLOY=1 — skipping cad-event-bus / CadSessionOpen sidecar deploy"
fi

echo "   Web app (ECS):   ./scripts/deploy-web-ecs.sh ${STAGE}"
echo "   Marketing (S3): npm run deploy:marketing  (or ./scripts/deploy-marketing.sh)"
echo "   Desktop uploads: ./scripts/upload-desktop-downloads.sh ${STAGE} …"
