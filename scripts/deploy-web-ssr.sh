#!/usr/bin/env bash
set -euo pipefail

# Deploys AWS-native SSR web runtime (infra only — see infra/web-ssr-infra-template.yaml):
# ECR + ECS cluster + task definition + ALB + CloudFront + WAF + Route53. ECS **service** is created/updated by
# scripts/deploy-web-no-docker.sh (Step 6) after this stack succeeds.
#
# Main API/Cognito stack outputs (HttpApiUrl, UserPoolId, etc.) come from the SAM deploy via
# `scripts/deploy.sh` (nested `infra/template.yaml`). Pass those values here as COGNITO_* and API_BASE_URL.
#
# Required env:
#   VPC_ID
#   PRIVATE_SUBNET_IDS (comma-separated)
#   PUBLIC_SUBNET_IDS (comma-separated)
#   ROUTE53_HOSTED_ZONE_ID
#   CLOUDFRONT_CERT_ARN (us-east-1)
#   ALB_CERT_ARN (same region as stack)
#   API_BASE_URL
#   API_BASE_URL_2 or API_UPSTREAM_BASE_2 (optional — stack-2 API Gateway for comms + contact-sales)
#   COGNITO_USER_POOL_ID
#   COGNITO_CLIENT_ID
#
# Optional env:
#   STAGE (default prod)
#   APP_NAME (default rapid-cortex)
#   ROOT_DOMAIN (default rapidcortex.us)
#   STACK_NAME (default ${APP_NAME}-web-ssr-${STAGE})
#   COGNITO_REGION (default AWS_REGION)
#   ECR_REPOSITORY_OVERRIDE (e.g. rapid-cortex-web-ssr) — use existing ECR, skip create
#   ECS_ASSIGN_PUBLIC_IP (ENABLED|DISABLED, default ENABLED for default VPC)
#   ATTACH_CLOUDFRONT_ALIASES (true|false, default true) — apex + www CloudFront aliases. Set false when marketing
#     owns apex/www; use ATTACH_APP_SUBDOMAIN_ALIAS for app.${ROOT_DOMAIN} instead.
#   APP_SUBDOMAIN_PREFIX (default app) — CloudFront/Route53 prefix (app vs app-staging).
#   ATTACH_APP_SUBDOMAIN_ALIAS (true|false, default true) — {prefix}.${ROOT_DOMAIN} CloudFront alias.
#   CREATE_ROUTE53_ALIAS_RECORDS (true|false, default true) — when Attach… is true: create apex/www A/AAAA in Route53.
#     Set false if those names already exist until you delete them or repoint DNS manually.
#   CREATE_ROUTE53_APP_SUBDOMAIN_RECORDS (true|false, default true) — app subdomain A/AAAA in Route53.
#   PUBLIC_SITE_URL (optional) — NEXT_PUBLIC_SITE_URL on ECS (default template: https://app.rapidcortex.us).
#   ALLOWED_ORIGINS (optional) — APP_ALLOWED_ORIGINS on ECS (comma-separated https origins).
#   AGENCY_CIDRS (optional) — comma-separated agency network CIDRs for CDN WAF allowlist.
#   WAF_SECURITY_ALERT_EMAIL (optional) — SNS subscription for CDN WAF CloudWatch alarms.
#   WAF_RATE_LIMIT_5M (optional) — CDN WAF per-IP rate limit (default 2000).
#   WAF_LOG_RETENTION_DAYS (optional) — aws-waf-logs-* retention (default 365).

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

STAGE="${STAGE:-prod}"
APP_NAME="${APP_NAME:-rapid-cortex}"
ROOT_DOMAIN="${ROOT_DOMAIN:-rapidcortex.us}"
APP_SUBDOMAIN_PREFIX="${APP_SUBDOMAIN_PREFIX:-app}"
STACK_NAME="${STACK_NAME:-${APP_NAME}-web-ssr-${STAGE}}"

if [[ "${STAGE}" == "staging" && "${APP_SUBDOMAIN_PREFIX}" == "app" ]]; then
  echo "ERROR: staging web SSR must not use AppSubdomainPrefix=app (that is live production app.${ROOT_DOMAIN})." >&2
  echo "  export APP_SUBDOMAIN_PREFIX=app-staging" >&2
  exit 1
fi

: "${VPC_ID:?VPC_ID is required}"
: "${PRIVATE_SUBNET_IDS:?PRIVATE_SUBNET_IDS is required}"
: "${PUBLIC_SUBNET_IDS:?PUBLIC_SUBNET_IDS is required}"
: "${ROUTE53_HOSTED_ZONE_ID:?ROUTE53_HOSTED_ZONE_ID is required}"
: "${CLOUDFRONT_CERT_ARN:?CLOUDFRONT_CERT_ARN is required}"
: "${ALB_CERT_ARN:?ALB_CERT_ARN is required}"
: "${API_BASE_URL:?API_BASE_URL is required}"
: "${COGNITO_USER_POOL_ID:?COGNITO_USER_POOL_ID is required}"
: "${COGNITO_CLIENT_ID:?COGNITO_CLIENT_ID is required}"

AWS_REGION="${AWS_REGION:-us-east-1}"
COGNITO_REGION="${COGNITO_REGION:-$AWS_REGION}"
ECS_ASSIGN_PUBLIC_IP="${ECS_ASSIGN_PUBLIC_IP:-ENABLED}"
ECR_REPOSITORY_OVERRIDE="${ECR_REPOSITORY_OVERRIDE:-}"
ATTACH_CLOUDFRONT_ALIASES="${ATTACH_CLOUDFRONT_ALIASES:-true}"
ATTACH_APP_SUBDOMAIN_ALIAS="${ATTACH_APP_SUBDOMAIN_ALIAS:-true}"
ATTACH_REPORT_SUBDOMAIN_ALIAS="${ATTACH_REPORT_SUBDOMAIN_ALIAS:-false}"
CREATE_ROUTE53_ALIAS_RECORDS="${CREATE_ROUTE53_ALIAS_RECORDS:-true}"
CREATE_ROUTE53_APP_SUBDOMAIN_RECORDS="${CREATE_ROUTE53_APP_SUBDOMAIN_RECORDS:-true}"
CREATE_ROUTE53_REPORT_SUBDOMAIN_RECORDS="${CREATE_ROUTE53_REPORT_SUBDOMAIN_RECORDS:-false}"

# Build overrides as an array so `set -u` never expands an empty `${PARAM_EXTRA[@]}`.
DEPLOY_OVERRIDES=(
  "AppName=${APP_NAME}"
  "DeploymentStage=${STAGE}"
  "VpcId=${VPC_ID}"
  "PrivateSubnetIds=${PRIVATE_SUBNET_IDS}"
  "PublicSubnetIds=${PUBLIC_SUBNET_IDS}"
  "RootDomainName=${ROOT_DOMAIN}"
  "AppSubdomainPrefix=${APP_SUBDOMAIN_PREFIX}"
  "AttachCloudFrontAliases=${ATTACH_CLOUDFRONT_ALIASES}"
  "AttachAppSubdomainAlias=${ATTACH_APP_SUBDOMAIN_ALIAS}"
  "AttachReportSubdomainAlias=${ATTACH_REPORT_SUBDOMAIN_ALIAS}"
  "CreateRoute53AliasRecords=${CREATE_ROUTE53_ALIAS_RECORDS}"
  "CreateRoute53AppSubdomainRecords=${CREATE_ROUTE53_APP_SUBDOMAIN_RECORDS}"
  "CreateRoute53ReportSubdomainRecords=${CREATE_ROUTE53_REPORT_SUBDOMAIN_RECORDS}"
  "Route53HostedZoneId=${ROUTE53_HOSTED_ZONE_ID}"
  "ViewerCertificateArn=${CLOUDFRONT_CERT_ARN}"
  "OriginAlbCertificateArn=${ALB_CERT_ARN}"
  "ApiBaseUrl=${API_BASE_URL}"
  "CognitoUserPoolId=${COGNITO_USER_POOL_ID}"
  "CognitoClientId=${COGNITO_CLIENT_ID}"
  "CognitoRegion=${COGNITO_REGION}"
  "EcsAssignPublicIp=${ECS_ASSIGN_PUBLIC_IP}"
)
if [[ -n "$ECR_REPOSITORY_OVERRIDE" ]]; then
  DEPLOY_OVERRIDES+=( "EcrRepositoryOverride=${ECR_REPOSITORY_OVERRIDE}" )
fi
if [[ -n "${COGNITO_DOMAIN:-}" ]]; then
  DEPLOY_OVERRIDES+=( "CognitoHostedUiDomain=${COGNITO_DOMAIN}" )
fi
API_BASE_URL_2="${API_BASE_URL_2:-${API_UPSTREAM_BASE_2:-}}"
if [[ -n "${API_BASE_URL_2}" ]]; then
  DEPLOY_OVERRIDES+=( "ApiBaseUrl2=${API_BASE_URL_2}" )
fi
for n in 3 4 5; do
  api_var="API_BASE_URL_${n}"
  upstream_var="API_UPSTREAM_BASE_${n}"
  v="${!api_var:-${!upstream_var:-}}"
  if [[ -n "${v}" ]]; then
    DEPLOY_OVERRIDES+=( "ApiBaseUrl${n}=${v}" )
  fi
done
if [[ -n "${PUBLIC_SITE_URL:-}" ]]; then
  DEPLOY_OVERRIDES+=( "PublicSiteUrl=${PUBLIC_SITE_URL}" )
fi
if [[ -n "${NEXT_PUBLIC_MARKETING_SITE_URL:-}" ]]; then
  DEPLOY_OVERRIDES+=( "MarketingSiteUrl=${NEXT_PUBLIC_MARKETING_SITE_URL}" )
fi
if [[ -n "${ALLOWED_ORIGINS:-}" ]]; then
  DEPLOY_OVERRIDES+=( "AllowedOrigins=${ALLOWED_ORIGINS}" )
fi
if [[ -n "${NEXT_PUBLIC_REPORT_ORIGIN:-}" ]]; then
  DEPLOY_OVERRIDES+=( "ReportSiteUrl=${NEXT_PUBLIC_REPORT_ORIGIN}" )
fi
if [[ -n "${AGENCY_CIDRS:-}" ]]; then
  DEPLOY_OVERRIDES+=( "AgencyAllowlistCIDRs=${AGENCY_CIDRS}" )
fi
if [[ -n "${WAF_SECURITY_ALERT_EMAIL:-}" ]]; then
  DEPLOY_OVERRIDES+=( "WafSecurityAlertEmail=${WAF_SECURITY_ALERT_EMAIL}" )
fi
if [[ -n "${WAF_RATE_LIMIT_5M:-}" ]]; then
  DEPLOY_OVERRIDES+=( "WafRateLimitPer5Min=${WAF_RATE_LIMIT_5M}" )
fi
if [[ -n "${WAF_LOG_RETENTION_DAYS:-}" ]]; then
  DEPLOY_OVERRIDES+=( "WafLogRetentionDays=${WAF_LOG_RETENTION_DAYS}" )
fi
GRANT_GENERATE_FUNCTION_NAME="${GRANT_GENERATE_FUNCTION_NAME:-}"
GRANT_GENERATE_FUNCTION_ARN="${GRANT_GENERATE_FUNCTION_ARN:-}"
GRANT_WRITER_FUNCTION_NAME="${GRANT_WRITER_FUNCTION_NAME:-}"
GRANT_WRITER_FUNCTION_ARN="${GRANT_WRITER_FUNCTION_ARN:-}"
if [[ -z "$GRANT_GENERATE_FUNCTION_NAME" || -z "$GRANT_GENERATE_FUNCTION_ARN" ]]; then
  # Prefer root stack outputs when not supplied explicitly.
  ROOT_STACK="rapid-cortex-${STAGE}"
  if [[ -z "$GRANT_GENERATE_FUNCTION_NAME" ]]; then
    GRANT_GENERATE_FUNCTION_NAME="$(
      aws cloudformation describe-stacks --region "$AWS_REGION" --stack-name "$ROOT_STACK" \
        --query "Stacks[0].Outputs[?OutputKey=='GenerateGrantPackageFunctionName'].OutputValue | [0]" \
        --output text 2>/dev/null || true
    )"
  fi
  if [[ -z "$GRANT_GENERATE_FUNCTION_ARN" ]]; then
    GRANT_GENERATE_FUNCTION_ARN="$(
      aws cloudformation describe-stacks --region "$AWS_REGION" --stack-name "$ROOT_STACK" \
        --query "Stacks[0].Outputs[?OutputKey=='GenerateGrantPackageFunctionArn'].OutputValue | [0]" \
        --output text 2>/dev/null || true
    )"
  fi
fi
if [[ -n "$GRANT_GENERATE_FUNCTION_NAME" && "$GRANT_GENERATE_FUNCTION_NAME" != "None" ]]; then
  DEPLOY_OVERRIDES+=( "GrantGenerateFunctionName=${GRANT_GENERATE_FUNCTION_NAME}" )
fi
if [[ -n "$GRANT_GENERATE_FUNCTION_ARN" && "$GRANT_GENERATE_FUNCTION_ARN" != "None" ]]; then
  DEPLOY_OVERRIDES+=( "GrantGenerateFunctionArn=${GRANT_GENERATE_FUNCTION_ARN}" )
fi
if [[ -z "$GRANT_WRITER_FUNCTION_NAME" || -z "$GRANT_WRITER_FUNCTION_ARN" ]]; then
  ROOT_STACK="rapid-cortex-${STAGE}"
  if [[ -z "$GRANT_WRITER_FUNCTION_NAME" ]]; then
    GRANT_WRITER_FUNCTION_NAME="$(
      aws cloudformation describe-stacks --region "$AWS_REGION" --stack-name "$ROOT_STACK" \
        --query "Stacks[0].Outputs[?OutputKey=='GrantWriterFunctionName'].OutputValue | [0]" \
        --output text 2>/dev/null || true
    )"
  fi
  if [[ -z "$GRANT_WRITER_FUNCTION_ARN" ]]; then
    GRANT_WRITER_FUNCTION_ARN="$(
      aws cloudformation describe-stacks --region "$AWS_REGION" --stack-name "$ROOT_STACK" \
        --query "Stacks[0].Outputs[?OutputKey=='GrantWriterFunctionArn'].OutputValue | [0]" \
        --output text 2>/dev/null || true
    )"
  fi
fi
if [[ -n "$GRANT_WRITER_FUNCTION_NAME" && "$GRANT_WRITER_FUNCTION_NAME" != "None" ]]; then
  DEPLOY_OVERRIDES+=( "GrantWriterFunctionName=${GRANT_WRITER_FUNCTION_NAME}" )
fi
if [[ -n "$GRANT_WRITER_FUNCTION_ARN" && "$GRANT_WRITER_FUNCTION_ARN" != "None" ]]; then
  DEPLOY_OVERRIDES+=( "GrantWriterFunctionArn=${GRANT_WRITER_FUNCTION_ARN}" )
fi
if [[ -n "${ANTHROPIC_API_KEY_SECRET_ARN:-}" ]]; then
  DEPLOY_OVERRIDES+=( "AnthropicApiKeySecretArn=${ANTHROPIC_API_KEY_SECRET_ARN}" )
fi
if [[ -z "${GUEST_ASSIST_SESSION_SECRET:-}" && -n "${GUEST_ASSIST_SESSION_SECRET_ARN:-}" ]]; then
  # shellcheck source=scripts/lib/resolve-guest-assist-secret.sh
  # ROOT is set earlier in this script to the repo root.
  source "${ROOT}/scripts/lib/resolve-guest-assist-secret.sh" || true
fi
if [[ -n "${GUEST_ASSIST_SESSION_SECRET:-}" ]]; then
  DEPLOY_OVERRIDES+=( "GuestAssistSessionSecret=${GUEST_ASSIST_SESSION_SECRET}" )
fi
if [[ -n "${GUEST_ASSIST_SESSION_SECRET_ARN:-}" ]]; then
  DEPLOY_OVERRIDES+=( "GuestAssistSessionSecretArn=${GUEST_ASSIST_SESSION_SECRET_ARN}" )
fi
WS_URL="${NEXT_PUBLIC_WEBSOCKET_URL:-}"
if [[ -z "$WS_URL" ]]; then
  ROOT_STACK="${API_STACK_NAME:-rapid-cortex-${STAGE}}"
  WS_URL="$(
    aws cloudformation describe-stacks --region "$AWS_REGION" --stack-name "$ROOT_STACK" \
      --query "Stacks[0].Outputs[?OutputKey=='WebSocketApiUrl'].OutputValue | [0]" \
      --output text 2>/dev/null || true
  )"
  # Live API is rapid-cortex-dev even when the web SSR stack STAGE is prod.
  if [[ -z "$WS_URL" || "$WS_URL" == "None" ]] && [[ "$ROOT_STACK" != "rapid-cortex-dev" ]]; then
    WS_URL="$(
      aws cloudformation describe-stacks --region "$AWS_REGION" --stack-name "rapid-cortex-dev" \
        --query "Stacks[0].Outputs[?OutputKey=='WebSocketApiUrl'].OutputValue | [0]" \
        --output text 2>/dev/null || true
    )"
  fi
fi
if [[ -n "$WS_URL" && "$WS_URL" != "None" ]]; then
  DEPLOY_OVERRIDES+=( "WebSocketUrl=${WS_URL}" )
fi

# Sales enablement Dynamo tables live on the API data-layer stage (often "dev" for live).
# Override with SALES_ENABLEMENT_STAGE= or leave empty to keep in-memory fallback.
SALES_ENABLEMENT_STAGE="${SALES_ENABLEMENT_STAGE:-}"
if [[ -z "$SALES_ENABLEMENT_STAGE" ]]; then
  # Prefer explicit API stack stage; live prod web still uses rapid-cortex-dev tables.
  SALES_ENABLEMENT_STAGE="${API_DEPLOYMENT_STAGE:-${SALES_DATA_STAGE:-dev}}"
fi
if [[ -n "$SALES_ENABLEMENT_STAGE" ]]; then
  DEPLOY_OVERRIDES+=( "SalesEnablementStage=${SALES_ENABLEMENT_STAGE}" )
fi

aws cloudformation deploy \
  --region "$AWS_REGION" \
  --template-file "$ROOT/infra/web-ssr-infra-template.yaml" \
  --stack-name "$STACK_NAME" \
  --capabilities CAPABILITY_NAMED_IAM \
  --no-fail-on-empty-changeset \
  --parameter-overrides "${DEPLOY_OVERRIDES[@]}"

echo ""
echo "SSR web stack outputs:"
aws cloudformation describe-stacks \
  --region "$AWS_REGION" \
  --stack-name "$STACK_NAME" \
  --query "Stacks[0].Outputs" \
  --output table
