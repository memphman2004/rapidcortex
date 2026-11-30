#!/usr/bin/env bash
# Source before deploying the engineering API stack:
#   source scripts/env-api-staging.sh
#   bash scripts/ensure-stage-orphan-resources.sh staging
#   bash scripts/deploy.sh staging --changeset-only
#
# Staging is the engineering environment. Live production is DeploymentStage=dev
# (rapid-cortex-dev / https://app.rapidcortex.us). Do not source this file and then
# run deploy.sh dev.
#
# Copy to scripts/env-api-staging.sh (gitignored) and fill any local overrides.

# Clear overrides from other env scripts (env-web-ssr-prod.sh sets STACK_NAME for ECS).
unset STACK_NAME
export APP_NAME="rapid-cortex"
export AWS_PROFILE="${AWS_PROFILE:-rapid-cortex}"
export AWS_REGION="${AWS_REGION:-us-east-1}"
export AWS_DEFAULT_REGION="${AWS_DEFAULT_REGION:-${AWS_REGION}}"

_ENV_API_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]:-${(%):-%x}}")/.." && pwd)"
# shellcheck source=scripts/lib/rapid-cortex-aws.sh
source "${_ENV_API_ROOT}/scripts/lib/rapid-cortex-aws.sh"
if ! rapid_cortex_assert_aws_account; then
  echo "Fix: export AWS_PROFILE=rapid-cortex (account ${RAPID_CORTEX_AWS_ACCOUNT_ID})" >&2
  return 1 2>/dev/null || exit 1
fi
unset _ENV_API_ROOT

export INCLUDE_DATA_LAYER_NESTED_STACK=true
export INCLUDE_APP_SAM_ALARMS_NESTED_STACK=true
export ENABLE_CLOUD_TRAIL=false
export MANAGE_API_DOMAIN_DNS=false
unset ROUTE53_HOSTED_ZONE_ID
unset API_DOMAIN_CERT_ARN
export API_SUBDOMAIN_PREFIX="${API_SUBDOMAIN_PREFIX:-api-staging}"
export COGNITO_DOMAIN_PREFIX="${COGNITO_DOMAIN_PREFIX:-rapidcortex-stg-158961537080}"

# Billing secrets already created by the failed Aug 2026 staging DataLayer (Retain).
export EXISTING_BILLING_PAYMENT_INSTRUCTIONS_SECRET_ARN="${EXISTING_BILLING_PAYMENT_INSTRUCTIONS_SECRET_ARN:-arn:aws:secretsmanager:us-east-1:158961537080:secret:rapid-cortex/staging/billing/payment-instructions-09Zlcz}"
export EXISTING_BILLING_SES_CREDENTIALS_SECRET_ARN="${EXISTING_BILLING_SES_CREDENTIALS_SECRET_ARN:-arn:aws:secretsmanager:us-east-1:158961537080:secret:rapid-cortex/staging/billing/ses-credentials-0yIlMB}"

if [[ -d '/Volumes/Mac Mini' ]]; then
  export SAM_BUILD_DIR="${SAM_BUILD_DIR:-/Volumes/Mac Mini/.rapid-cortex-sam-build-staging}"
else
  export SAM_BUILD_DIR="${SAM_BUILD_DIR:-${HOME}/.rapid-cortex-sam-build-staging}"
fi
export SAM_PARALLEL="${SAM_PARALLEL:-1}"

# Engineering web host + local Next against staging API. Never list app.rapidcortex.us here.
export HTTP_API_CORS_ORIGINS="https://app-staging.rapidcortex.us,http://localhost:3000"
export COGNITO_CALLBACK_URLS="https://app-staging.rapidcortex.us/api/auth/callback,https://app-staging.rapidcortex.us/auth/return-to-app,http://localhost:3000/api/auth/callback,http://localhost:3000/auth/return-to-app"
export COGNITO_LOGOUT_URLS="https://app-staging.rapidcortex.us,http://localhost:3000"
export COGNITO_NATIVE_CALLBACK_URLS="rapidcortex://oauth/callback,rapidcortex-desktop://oauth/callback,rapidcortex-ios://oauth/callback,rapidcortex-windows://oauth/callback,https://app-staging.rapidcortex.us/auth/return-to-app"

export ENABLE_LIVE_VIDEO_RESOURCES=true
export LIVE_VIDEO_PUBLIC_BASE_URL="https://app-staging.rapidcortex.us"
export KVS_SIGNALING_CHANNEL_NAME=rc-live-staging
export KVS_VIDEO_STREAM_NAME=rc-lvsv-staging
export KVS_STREAM_RETENTION_HOURS=24
export KVS_ENABLE_STORAGE=true

export CAD_POLLER_MOCK=1
export CAD_WRITEBACK_ENABLED=false
# Scenario Center stays off unless you opt in for QA (never on live DeploymentStage=dev).
export ENABLE_SCENARIO_API=false
unset NEXT_PUBLIC_ENABLE_CAD_WRITEBACK
unset CAD_WRITEBACK_REQUIRES_APPROVAL

export ENABLE_SILENT_TEXT=true
export VOICE_BRIDGE_ENABLED=true
export ENABLE_PINPOINT=true
export APP_PUBLIC_BASE_URL="https://app-staging.rapidcortex.us"
export APP_BASE_URL="https://app-staging.rapidcortex.us"

# Amazon Location Service (server-side geocode/route/geofence). Nested stack sets ALS_LOCATION_MOCK=false.
export ALS_PLACE_INDEX_NAME="${ALS_PLACE_INDEX_NAME:-rc-places-staging}"
export ALS_ROUTE_CALCULATOR_NAME="${ALS_ROUTE_CALCULATOR_NAME:-rc-routes-staging}"
export ALS_GEOFENCE_COLLECTION_NAME="${ALS_GEOFENCE_COLLECTION_NAME:-rc-geofences-staging}"
export ALS_TRACKER_NAME="${ALS_TRACKER_NAME:-rc-tracker-staging}"
# Hospital overlay (Places V2 SearchNearby). Nested stack also sets ENABLE_MAP_HOSPITALS=true.
export ENABLE_MAP_HOSPITALS="${ENABLE_MAP_HOSPITALS:-true}"
# Schools / campuses overlay (Places V2 SearchNearby). Nested stack also sets ENABLE_MAP_EDUCATION=true.
export ENABLE_MAP_EDUCATION="${ENABLE_MAP_EDUCATION:-true}"

# Shared account secrets (same ARNs as live). Isolation is Dynamo/S3/Cognito, not these keys.
export OPENAI_API_KEY_SECRET_ARN="${OPENAI_API_KEY_SECRET_ARN:-arn:aws:secretsmanager:us-east-1:158961537080:secret:rapid-cortex/ai/openai-kqZQ3D}"
export ANTHROPIC_API_KEY_SECRET_ARN="${ANTHROPIC_API_KEY_SECRET_ARN:-arn:aws:secretsmanager:us-east-1:158961537080:secret:rapid-cortex/ai/anthropic-fHk4y2}"
# Guest Assist staff WebSocket HMAC — Secrets Manager ARN only (never commit the secret value).
# export GUEST_ASSIST_SESSION_SECRET_ARN=arn:aws:secretsmanager:us-east-1:ACCOUNT:secret:rapid-cortex/staging/guest-assist/session-secret-XXXX
# source scripts/lib/resolve-guest-assist-secret.sh
export AZURE_SPEECH_KEY_SECRET_ARN="${AZURE_SPEECH_KEY_SECRET_ARN:-arn:aws:secretsmanager:us-east-1:158961537080:secret:rapid-cortex/multilingual/azure-keys-H28Jkj}"
export AZURE_TRANSLATION_KEY_SECRET_ARN="${AZURE_TRANSLATION_KEY_SECRET_ARN:-arn:aws:secretsmanager:us-east-1:158961537080:secret:rapid-cortex/multilingual/azure-keys-H28Jkj}"
export GOOGLE_CLOUD_PROJECT_ID="${GOOGLE_CLOUD_PROJECT_ID:-rapidcortex-prod}"
export GOOGLE_APPLICATION_CREDENTIALS_SECRET_ARN="${GOOGLE_APPLICATION_CREDENTIALS_SECRET_ARN:-arn:aws:secretsmanager:us-east-1:158961537080:secret:rapid-cortex/multilingual/google-service-account-xgBdWL}"

export ENABLE_CONNECT_NEST=true
export ENABLE_CONNECT_WYZE=false
export ENABLE_RAPID_VISION_WYZE=true
export WYZE_ENABLED=false
export WYZE_API_KEYS_SECRET_ARN="${WYZE_API_KEYS_SECRET_ARN:-arn:aws:secretsmanager:us-east-1:158961537080:secret:rapid-cortex/connect/wyze-api-keys-YIoY3S}"
export NEXT_PUBLIC_CONNECT_PUBLIC_BASE="${NEXT_PUBLIC_CONNECT_PUBLIC_BASE:-https://app-staging.rapidcortex.us}"
export NEST_REDIRECT_URI="${NEST_REDIRECT_URI:-https://app-staging.rapidcortex.us/api/cameras/providers/nest/callback}"
# Citizen enrollment at /connect/nest needs RC's own Device Access project secret:
# JSON { clientId, clientSecret, projectId } — apply at console.nest.google.com/device-access
# export NEST_RC_OAUTH_SECRET_ARN=""

export ENABLE_ESCALATION=true
export ENABLE_RMS=true
export ENABLE_QA_SCORING=true
export ENABLE_QA_SCORE_AFTER_ANALYSIS=true
export ENABLE_INCIDENT_MEDIA=true
export ENABLE_SOP_PROTOCOL_AI=true
export ENABLE_SOP_INTELLIGENCE=true
export ENABLE_NON_EMERGENCY_TRIAGE=true
export ENABLE_NG911_ASSIST=true
export NG911_DIVERSION_MOCK_SMS=true
export ENABLE_CALL_ASSIST=true
export ENABLE_CALL_ASSIST_GREETING_CONFIG=true
export ENABLE_RC_TRANSLATE=true
export TRANSLATE_MOCK=true
export ENABLE_RAPID_VISION=true
export ENABLE_RAPID_VISION_NEST=true
export ENABLE_RAPID_VISION_CALLER_VIDEO=true
export ENABLE_RAPID_VISION_DEMO=true
export ENABLE_RAPID_VISION_AI_WRITER=true
export ENABLE_RAPID_VISION_TRANSCRIPT=true
export ENABLE_VISION_AI=true
export ENABLE_VISION_AI_CLAUDE=true
export ENABLE_VISION_AI_THUMBNAILS=true
export ENABLE_VISION_AI_WS=true
export ENABLE_VISION_AI_ADMIN=true
export VISION_AI_MOCK=true
export ENABLE_CALL_ASSIST_CAD_PUSH=false
export ENABLE_CALL_ASSIST_RMS_DRAFT=false
export ENABLE_CALL_ASSIST_DEMO_MODE=false
export CALL_ASSIST_CONNECT_MOCK=true
export CALL_ASSIST_LEX_MOCK=true
# Live onboarding (when mocks are false) — deploy.sh auto-resolves from Lex stack + Connect if unset:
#   CALL_ASSIST_LEX_BOT_ROLE_ARN      ← rapid-cortex-lex-${STAGE} LexServiceRoleArn
#   CALL_ASSIST_FULFILLMENT_LAMBDA_ARN ← FulfillmentHookFunctionArn
#   CALL_ASSIST_LEX_BOT_ID / CALL_ASSIST_LEX_BOT_ALIAS_ID ← BotId / BotAliasId (SMS RecognizeText)
#   CALL_ASSIST_SMS_ORIGINATION_NUMBER ← two-way SMS DID (default +13198358230)
#   CALL_ASSIST_PRIMARY_QUEUE_ARN / CALL_ASSIST_EMERGENCY_QUEUE_ARN ← Demo Dispatcher / Call Assist Emergency
#   CALL_ASSIST_RAPIDSOS_SECRET_ARN   ← optional (not for KCPD RFP)
# Optional: seed Missouri Sunshine + 311/Parks/Water directory on first config write.
# export CALL_ASSIST_SEED_PROFILE=kcpd
# export CALL_ASSIST_SEED_AGENCY_ID=kcpd
export NEXT_PUBLIC_ENABLE_CALL_ASSIST="${NEXT_PUBLIC_ENABLE_CALL_ASSIST:-1}"
export NEXT_PUBLIC_ENABLE_CALL_ASSIST_GREETING_CONFIG="${NEXT_PUBLIC_ENABLE_CALL_ASSIST_GREETING_CONFIG:-1}"
export NEXT_PUBLIC_ENABLE_RC_TRANSLATE="${NEXT_PUBLIC_ENABLE_RC_TRANSLATE:-1}"
export NEXT_PUBLIC_ENABLE_RC_TRANSLATE_VENUE="${NEXT_PUBLIC_ENABLE_RC_TRANSLATE_VENUE:-1}"
export NEXT_PUBLIC_ENABLE_RC_TRANSLATE_CAMPUS="${NEXT_PUBLIC_ENABLE_RC_TRANSLATE_CAMPUS:-1}"
export NEXT_PUBLIC_ENABLE_RC_TRANSLATE_HOSPITAL="${NEXT_PUBLIC_ENABLE_RC_TRANSLATE_HOSPITAL:-1}"
export NEXT_PUBLIC_ENABLE_RAPID_VISION="${NEXT_PUBLIC_ENABLE_RAPID_VISION:-1}"
export NEXT_PUBLIC_ENABLE_RAPID_VISION_NEST="${NEXT_PUBLIC_ENABLE_RAPID_VISION_NEST:-1}"
export NEXT_PUBLIC_ENABLE_RAPID_VISION_CALLER_VIDEO="${NEXT_PUBLIC_ENABLE_RAPID_VISION_CALLER_VIDEO:-1}"
export NEXT_PUBLIC_ENABLE_RAPID_VISION_DEMO="${NEXT_PUBLIC_ENABLE_RAPID_VISION_DEMO:-1}"
export NEXT_PUBLIC_ENABLE_RAPID_VISION_AI_WRITER="${NEXT_PUBLIC_ENABLE_RAPID_VISION_AI_WRITER:-1}"
export NEXT_PUBLIC_ENABLE_RAPID_VISION_TRANSCRIPT="${NEXT_PUBLIC_ENABLE_RAPID_VISION_TRANSCRIPT:-1}"
export NEXT_PUBLIC_ENABLE_VISION_AI="${NEXT_PUBLIC_ENABLE_VISION_AI:-1}"
export NEXT_PUBLIC_ENABLE_VISION_AI_CLAUDE="${NEXT_PUBLIC_ENABLE_VISION_AI_CLAUDE:-1}"
export NEXT_PUBLIC_ENABLE_VISION_AI_THUMBNAILS="${NEXT_PUBLIC_ENABLE_VISION_AI_THUMBNAILS:-1}"
export NEXT_PUBLIC_ENABLE_VISION_AI_WS="${NEXT_PUBLIC_ENABLE_VISION_AI_WS:-1}"
export NEXT_PUBLIC_ENABLE_VISION_AI_ADMIN="${NEXT_PUBLIC_ENABLE_VISION_AI_ADMIN:-1}"
export NEXT_PUBLIC_ENABLE_RC_VIDEO="${NEXT_PUBLIC_ENABLE_RC_VIDEO:-1}"
export ENABLE_RC_VIDEO=true
export ENABLE_RC_VIDEO_ATTACH_STORAGE=false
export VIDEO_GATEWAY_URL="${VIDEO_GATEWAY_URL:-}"
export VIDEO_GATEWAY_SECRET_ARN="${VIDEO_GATEWAY_SECRET_ARN:-}"
# Rekognition stream analytics — opt-in cost gate (default off).
export ENABLE_RC_VIDEO_ANALYTICS=false
export ENABLE_CAD_BRIDGE=true
export CAD_BRIDGE_MOCK=true
export NEXT_PUBLIC_ENABLE_CAD_BRIDGE="${NEXT_PUBLIC_ENABLE_CAD_BRIDGE:-1}"
export ENABLE_C2C_HUB=true
export NEXT_PUBLIC_ENABLE_C2C_HUB="${NEXT_PUBLIC_ENABLE_C2C_HUB:-1}"
export ENABLE_CAD_MESH=true
export NEXT_PUBLIC_ENABLE_CAD_MESH="${NEXT_PUBLIC_ENABLE_CAD_MESH:-1}"
# Per-agency CAD API keys and webhook signing secrets (create before enabling a bridge):
#   rapid-cortex/cad-bridge/{agencyId}/cad-a-api-key
#   rapid-cortex/cad-bridge/{agencyId}/cad-b-api-key
#   (rc-cad-bridge/{agencyId}/... is also allowed)
# On-prem CAD over VPN: deploy.sh --vpc with CAD_BRIDGE_VPC_ID, CAD_BRIDGE_VPC_SUBNET_IDS,
# CAD_BRIDGE_VPC_SECURITY_GROUP_ID. Lambdas need NAT or VPC endpoints for SQS and Secrets Manager.
export ENABLE_VERTICAL_ALERTS=true
export NEXT_PUBLIC_ENABLE_VERTICAL_ALERTS="${NEXT_PUBLIC_ENABLE_VERTICAL_ALERTS:-1}"
export ENABLE_ENS_TEST_PROGRAM=true
export NEXT_PUBLIC_ENABLE_ENS_TEST_PROGRAM="${NEXT_PUBLIC_ENABLE_ENS_TEST_PROGRAM:-1}"
export ENABLE_FOURWINDS=true
export NEXT_PUBLIC_ENABLE_FOURWINDS="${NEXT_PUBLIC_ENABLE_FOURWINDS:-1}"
# Keep mock until: bash scripts/put-fourwinds-secret.sh --api-key '…' && FOURWINDS_MOCK=false
export FOURWINDS_MOCK="${FOURWINDS_MOCK:-true}"
# After first vertical-alerts deploy creates the secret, export EXISTING_FOURWINDS_SECRET_ARN=…
# staging placeholder ARN (created 2026-09-21):
# export EXISTING_FOURWINDS_SECRET_ARN=arn:aws:secretsmanager:us-east-1:158961537080:secret:rapid-cortex/staging/integrations/fourwinds-Ic3s9X
export ENABLE_PHYSICAL_SECURITY_INGEST=true
export NEXT_PUBLIC_ENABLE_PHYSICAL_SECURITY_INGEST="${NEXT_PUBLIC_ENABLE_PHYSICAL_SECURITY_INGEST:-1}"
export PHYSICAL_SECURITY_COMMANDS_ENABLED=false
export ENABLE_PHYSICAL_SECURITY_COMMANDS=false
export ENABLE_FIELD_COMMAND=true
export NEXT_PUBLIC_ENABLE_FIELD_COMMAND="${NEXT_PUBLIC_ENABLE_FIELD_COMMAND:-1}"
export ENABLE_FIELD_CONFIDENCE=true
export ENABLE_CAD_CONFIDENCE_GATE=true
export ENABLE_DISPATCHER_WELLNESS=true
export ENABLE_CALLER_CARD=true
export ENABLE_CROSS_JURISDICTION_SHARES=true
export ENABLE_LIVE_VIDEO=true
export ENABLE_TRANSIT_CAMERAS=true
export NEXT_PUBLIC_ENABLE_TRANSIT_CAMERAS="${NEXT_PUBLIC_ENABLE_TRANSIT_CAMERAS:-1}"
# Multi-CAD Connector — fail-closed. Do not set true until the nested CAD stack is deployed and the addon is entitled.
export ENABLE_CAD_CONNECTOR="${ENABLE_CAD_CONNECTOR:-false}"
export NEXT_PUBLIC_ENABLE_CAD_CONNECTOR="${NEXT_PUBLIC_ENABLE_CAD_CONNECTOR:-0}"
export CAD_CONNECTOR_MOCK="${CAD_CONNECTOR_MOCK:-false}"
export ENABLE_EMERGENCY_CONNECT=true
export ENABLE_HOSPITAL_ROUTING=true
export NEXT_PUBLIC_ENABLE_VERTICAL_TRANSIT="${NEXT_PUBLIC_ENABLE_VERTICAL_TRANSIT:-1}"
export ENABLE_SURGE=true
export ENABLE_RAPID_IQ=true
export NEXT_PUBLIC_ENABLE_RAPID_IQ="${NEXT_PUBLIC_ENABLE_RAPID_IQ:-1}"
export ENABLE_NEXIQ_SIGNALS=true
export NEXT_PUBLIC_ENABLE_NEXIQ_SIGNALS="${NEXT_PUBLIC_ENABLE_NEXIQ_SIGNALS:-1}"
# S3 intake bucket → POST /api/signals bridge for Claude scheduled runs (defaults ON when unset).
export ENABLE_NEXIQ_SIGNALS_S3_INGEST=true
export ENABLE_RAPID_IQ_PIPELINE=true
export ENABLE_SALES_AUTOMATION=true
export NEXT_PUBLIC_ENABLE_SALES_AUTOMATION="${NEXT_PUBLIC_ENABLE_SALES_AUTOMATION:-1}"
export ENABLE_SALES_TOOLS=true
export NEXT_PUBLIC_ENABLE_SALES_TOOLS="${NEXT_PUBLIC_ENABLE_SALES_TOOLS:-1}"
# NC Sales Automation campaign mail via Microsoft Graph (jeff@nexcortiq.us).
export OUTLOOK_SALES_MAILBOX="${OUTLOOK_SALES_MAILBOX:-jeff@nexcortiq.us}"
export OUTLOOK_GRAPH_MOCK="${OUTLOOK_GRAPH_MOCK:-false}"
export OUTLOOK_OAUTH_CLIENT_ID="${OUTLOOK_OAUTH_CLIENT_ID:-6110ccac-58b6-4976-86c9-46339151aa9f}"
export OUTLOOK_OAUTH_TENANT="${OUTLOOK_OAUTH_TENANT:-0a85f08a-54a8-43de-bdc1-4ad4e52d3af8}"
export OUTLOOK_OAUTH_CLIENT_SECRET_ARN="${OUTLOOK_OAUTH_CLIENT_SECRET_ARN:-arn:aws:secretsmanager:us-east-1:158961537080:secret:rapid-cortex/rapid-iq/outlook-oauth-3klLxF}"
export OUTLOOK_OAUTH_REDIRECT_URI="${OUTLOOK_OAUTH_REDIRECT_URI:-https://app.rapidcortex.us/rc-admin/sales-automation/outlook-callback}"
export RAPID_IQ_AI_ENABLED="${RAPID_IQ_AI_ENABLED:-true}"
# Opportunity Intelligence web-search URL discovery. Default off (~$2/day when true).
export OPENAI_WEB_SEARCH_ENABLED="${OPENAI_WEB_SEARCH_ENABLED:-false}"
export RAPIDIQ_MODEL_CLASSIFICATION="${RAPIDIQ_MODEL_CLASSIFICATION:-gpt-4o-mini}"
export RAPIDIQ_MODEL_ANALYSIS="${RAPIDIQ_MODEL_ANALYSIS:-gpt-4o}"
export RAPIDIQ_MODEL_STRATEGY="${RAPIDIQ_MODEL_STRATEGY:-gpt-4o}"
export ENABLE_CONFERENCES=true
export RAPID_IQ_COLLECTORS_MOCK="${RAPID_IQ_COLLECTORS_MOCK:-1}"
export RAPID_IQ_INGEST_SINCE="${RAPID_IQ_INGEST_SINCE:-2026-01-01}"
export ENABLE_RCS=true
export ENABLE_AUTOMATED_INVOICES=true
export AUTO_SEND_INVOICES=false
export NEXT_PUBLIC_ENABLE_AUTOMATED_INVOICES="${NEXT_PUBLIC_ENABLE_AUTOMATED_INVOICES:-1}"
export ENABLE_SUPPORT_FORM=true
export NEXT_PUBLIC_ENABLE_SUPPORT_FORM="${NEXT_PUBLIC_ENABLE_SUPPORT_FORM:-1}"
export TICKETS_TABLE="rapid-cortex-support-tickets-staging"
export SUPPORT_EMAIL="support@nexcortiq.us"

export RAPID_IQ_OPPORTUNITIES_TABLE="rapid-cortex-rapid-iq-opportunities-staging"
export RAPID_IQ_SIGNALS_TABLE="rapid-cortex-rapid-iq-signals-staging"
export RAPID_IQ_CONTACTS_TABLE="rapid-cortex-rapid-iq-contacts-staging"
export RAPID_IQ_SOURCES_TABLE="rapid-cortex-rapid-iq-sources-staging"
export RAPID_IQ_JURISDICTIONS_TABLE="rapid-cortex-rapid-iq-jurisdictions-staging"
export RAPID_IQ_STATE_COVERAGE_TABLE="rapid-cortex-rapid-iq-state-coverage-staging"
export CONFERENCES_TABLE="rapid-cortex-conferences-staging"
export CONTACT_COMPANIES_TABLE="rapid-cortex-contact-companies-staging"
export CONTACT_PERSONS_TABLE="rapid-cortex-contact-persons-staging"
export RCS_CALLS_TABLE="rapid-cortex-rcs-calls-staging"
export RCS_UNITS_TABLE="rapid-cortex-rcs-units-staging"
export RCS_ESCALATION_TABLE="rapid-cortex-rcs-escalation-staging"
export QR_NFC_CODES_TABLE="rapid-cortex-qr-nfc-codes-staging"

# Cognito — populated after the staging API stack is CREATE/UPDATE_COMPLETE.
if aws cloudformation describe-stacks --stack-name rapid-cortex-staging --region us-east-1 >/dev/null 2>&1; then
  export COGNITO_USER_POOL_ID="$(aws cloudformation describe-stacks --stack-name rapid-cortex-staging --region us-east-1 --query 'Stacks[0].Outputs[?OutputKey==`UserPoolId`].OutputValue' --output text 2>/dev/null || true)"
  export COGNITO_CLIENT_ID="$(aws cloudformation describe-stacks --stack-name rapid-cortex-staging --region us-east-1 --query 'Stacks[0].Outputs[?OutputKey==`UserPoolClientId`].OutputValue' --output text 2>/dev/null || true)"
  export COGNITO_NATIVE_CLIENT_ID="$(aws cloudformation describe-stacks --stack-name rapid-cortex-staging --region us-east-1 --query 'Stacks[0].Outputs[?OutputKey==`NativeUserPoolClientId`].OutputValue' --output text 2>/dev/null || true)"
  export COGNITO_ISSUER="$(aws cloudformation describe-stacks --stack-name rapid-cortex-staging --region us-east-1 --query 'Stacks[0].Outputs[?OutputKey==`CognitoIssuer`].OutputValue' --output text 2>/dev/null || true)"
  export IMPORTED_COGNITO_USER_POOL_ID="${COGNITO_USER_POOL_ID:-}"
  export IMPORTED_COGNITO_WEB_CLIENT_ID="${COGNITO_CLIENT_ID:-}"
  export IMPORTED_COGNITO_NATIVE_CLIENT_ID="${COGNITO_NATIVE_CLIENT_ID:-}"
  export IMPORTED_COGNITO_ISSUER="${COGNITO_ISSUER:-}"
else
  echo "NOTE: rapid-cortex-staging is not complete yet — Cognito exports will populate after the first successful API deploy." >&2
fi

# --- Vehicle Connect / Tesla (ADR-VC-004: every flag defaults OFF; unset = OFF) ---
# Server-enforced and fail-closed. A flag never grants authorization by itself: gates also require the
# capability registry, a dual-control ManufacturerApprovalRecord, consent, and (production-class stages) a
# human VC-PROD-APPROVAL reference. Do not set any of these to true outside an approved local/staging test.
# Parent switch for every Vehicle Connect feature
export VEHICLE_CONNECT_ENABLED=false
# Public participant portal (connect.nexcortiq.us)
export VEHICLE_CONNECT_PUBLIC_PORTAL_ENABLED=false
# Simulation / mock manufacturer data only
export VEHICLE_CONNECT_SIMULATION_ENABLED=false
# Participant registration
export VEHICLE_CONNECT_REGISTRATION_ENABLED=false
# Participant SMS notifications
export VEHICLE_CONNECT_SMS_ENABLED=false
# Participant email notifications
export VEHICLE_CONNECT_EMAIL_ENABLED=false
# Participant PWA notifications
export VEHICLE_CONNECT_PWA_ENABLED=false
# Manual footage upload (independent of any manufacturer approval)
export VEHICLE_CONNECT_MANUAL_UPLOAD_ENABLED=false
# Recorded-video handling (never labels recorded footage as live)
export VEHICLE_CONNECT_RECORDED_VIDEO_ENABLED=false
# Live video (any manufacturer)
export VEHICLE_CONNECT_LIVE_VIDEO_ENABLED=false
# Responder sharing of reviewed media
export VEHICLE_CONNECT_RESPONDER_SHARING_ENABLED=false
# Manufacturer-sourced location
export VEHICLE_CONNECT_MANUFACTURER_LOCATION_ENABLED=false
# Native in-vehicle notifications
export VEHICLE_CONNECT_NATIVE_NOTIFICATIONS_ENABLED=false
# Tesla manufacturer integration (parent for all Tesla features)
export VEHICLE_CONNECT_TESLA_ENABLED=false
# Written Tesla emergency-use authorization is recorded. Never overrides the approval record or consent
export TESLA_EMERGENCY_USE_APPROVED=false
# Fleet Telemetry (preparation only; nothing is configured)
export TESLA_TELEMETRY_ENABLED=false
# Tesla live exterior camera
export TESLA_LIVE_VIDEO_ENABLED=false
# Direct Tesla recording retrieval (stays unmapped)
export TESLA_RECORDED_VIDEO_API_ENABLED=false
# Set true ONLY after Tesla confirms an officially supported camera interface and it is independently verified
export TESLA_LIVE_CAMERA_TECHNICALLY_VERIFIED=false
# PENDING FOUNDER APPROVAL: Tesla public-key hosting and partner registration
export VEHICLE_CONNECT_TESLA_PUBLIC_KEY_ENABLED=false
# PENDING FOUNDER APPROVAL: Tesla OAuth account linking
export VEHICLE_CONNECT_TESLA_OAUTH_LINKING_ENABLED=false
# PENDING FOUNDER APPROVAL: allows ANY outbound request to Tesla. false = zero external calls
export TESLA_LIVE_HTTP_ENABLED=false

echo "✅ Staging API env ready — MANAGE_API_DOMAIN_DNS=${MANAGE_API_DOMAIN_DNS} API_SUBDOMAIN_PREFIX=${API_SUBDOMAIN_PREFIX} CAD_WRITEBACK_ENABLED=${CAD_WRITEBACK_ENABLED}"
