#!/usr/bin/env bash
# Vehicle Connect deploy guard. Source or run before ANY Vehicle Connect infrastructure operation.
# Phase 1 allows staging only. Usage: vehicle-connect-deploy-guard.sh <stage> [host]
#
#   staging                -> allowed (account must be 158961537080)
#   dev                    -> REFUSED (DeploymentStage=dev is live production)
#   prod | pilot | other   -> REFUSED unless VC_PROD_APPROVAL_REF matches VC-PROD-APPROVAL-YYYY-MM-DD-XXXXXX
#                            AND VC_PROD_DEPLOY_AUTHORIZED=1; Phase 1 definitions still refuse (see below)
set -euo pipefail

STAGE="${1:-}"
HOST="${2:-}"
EXPECTED_ACCOUNT="158961537080"

die() { echo "vehicle-connect-deploy-guard: REFUSED: $*" >&2; exit 1; }

[[ -n "$STAGE" ]] || die "stage argument required"

# Forbidden hostname, regardless of stage.
if [[ "$HOST" == *"connect-dev.nexcortiq.us"* ]]; then
  die "connect-dev.nexcortiq.us is forbidden (DeploymentStage=dev is live production)"
fi
if [[ -n "$HOST" ]]; then
  case "$STAGE" in
    staging) [[ "$HOST" == "connect-staging.nexcortiq.us" ]] || die "staging must serve connect-staging.nexcortiq.us, got '$HOST'" ;;
    *)       [[ "$HOST" == "connect.nexcortiq.us" ]] || die "production-class stage must serve connect.nexcortiq.us, got '$HOST'" ;;
  esac
fi

if [[ "$STAGE" == "dev" ]]; then
  die "stage 'dev' is live production and is not a Vehicle Connect sandbox"
fi

if [[ "$STAGE" != "staging" ]]; then
  [[ "${VC_PROD_APPROVAL_REF:-}" =~ ^VC-PROD-APPROVAL-[0-9]{4}-[0-9]{2}-[0-9]{2}-[A-Z0-9]{6}$ ]] \
    || die "stage '$STAGE' requires VC_PROD_APPROVAL_REF=VC-PROD-APPROVAL-YYYY-MM-DD-XXXXXX"
  [[ "${VC_PROD_DEPLOY_AUTHORIZED:-}" == "1" ]] || die "stage '$STAGE' requires VC_PROD_DEPLOY_AUTHORIZED=1"
  die "Phase 1 infrastructure definition is staging-only; a production definition needs a separate approved changeset"
fi

# Never run from an external volume for deploys (see global deploy rules).
if [[ "$PWD" == /Volumes/* && "${ALLOW_EXTERNAL_DRIVE:-}" != "1" ]]; then
  die "run from the internal drive (repo is under /Volumes); set ALLOW_EXTERNAL_DRIVE=1 only in CI"
fi

# Account discipline: this must be nexcortiq-prod, never the CAD account.
if command -v aws >/dev/null 2>&1; then
  ACCOUNT="$(aws sts get-caller-identity --query Account --output text 2>/dev/null || true)"
  [[ "$ACCOUNT" == "$EXPECTED_ACCOUNT" ]] || die "AWS account is '${ACCOUNT:-unknown}', expected $EXPECTED_ACCOUNT (never 621957412915)"
fi

echo "vehicle-connect-deploy-guard: OK (stage=$STAGE)"
