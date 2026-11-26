#!/usr/bin/env bash
# fix-cloudfront-tls.sh — SEC-TLS-001 remediation
# Upgrades CloudFront distributions still using TLSv1 / TLSv1.1 to TLSv1.2_2021.
#
# CJIS Security Policy §5.10.1.2 prohibits TLS < 1.2.
# Five distributions were found during the 2026-11-25 security audit with
# MinimumProtocolVersion: TLSv1.
#
# Usage:
#   bash scripts/fix-cloudfront-tls.sh [dry-run]
#
# Without dry-run, the script will:
#   1. List all distributions with TLSv1 or TLSv1.1 minimum protocol.
#   2. For each, update ViewerCertificate.MinimumProtocolVersion to TLSv1.2_2021.
#   3. Wait for the distribution to finish deploying.
#
# Prerequisites: AWS CLI ≥2, correct profile / credentials, jq.
set -euo pipefail

DRY_RUN="${1:-}"
REGION="us-east-1"
TARGET_VERSION="TLSv1.2_2021"
PROFILE_ARGS=()
[[ -n "${AWS_PROFILE:-}" ]] && PROFILE_ARGS=(--profile "${AWS_PROFILE}")

echo "==> Scanning CloudFront distributions for TLS < 1.2 (SEC-TLS-001)"
echo "    dry-run: ${DRY_RUN:-false}"
echo ""

# Get all distribution summaries
DISTRIBUTIONS=$(aws "${PROFILE_ARGS[@]+"${PROFILE_ARGS[@]}"}" \
  cloudfront list-distributions \
  --query "DistributionList.Items[].{Id:Id, DomainName:DomainName, TLS:ViewerCertificate.MinimumProtocolVersion, Comment:Comment}" \
  --output json 2>/dev/null)

LEGACY_DISTS=$(echo "$DISTRIBUTIONS" | jq -r \
  '.[] | select(.TLS == "TLSv1" or .TLS == "TLSv1.1" or .TLS == null) | [.Id, .DomainName, (.TLS // "null"), .Comment] | @tsv')

if [[ -z "$LEGACY_DISTS" ]]; then
  echo "✅ No distributions with TLS < 1.2 found. Nothing to do."
  exit 0
fi

echo "Distributions requiring upgrade:"
echo "$LEGACY_DISTS" | while IFS=$'\t' read -r dist_id domain tls comment; do
  echo "  ${dist_id}  ${domain}  TLS=${tls}  Comment=${comment}"
done
echo ""

if [[ "$DRY_RUN" == "dry-run" ]]; then
  echo "Dry-run mode — no changes made."
  exit 0
fi

# Confirm before proceeding
echo "This will update MinimumProtocolVersion to ${TARGET_VERSION} on the above distribution(s)."
echo "Press ENTER to continue or Ctrl+C to abort."
read -r

UPDATED=0
ERRORS=0

echo "$LEGACY_DISTS" | while IFS=$'\t' read -r dist_id domain tls comment; do
  echo "--- Updating ${dist_id} (${domain}) from ${tls} to ${TARGET_VERSION}"

  # Get current config + ETag
  CONFIG_JSON=$(aws "${PROFILE_ARGS[@]+"${PROFILE_ARGS[@]}"}" \
    cloudfront get-distribution-config \
    --id "${dist_id}" \
    --output json)

  ETAG=$(echo "$CONFIG_JSON" | jq -r '.ETag')
  DISTRIBUTION_CONFIG=$(echo "$CONFIG_JSON" | jq '.DistributionConfig')

  # Patch MinimumProtocolVersion
  PATCHED_CONFIG=$(echo "$DISTRIBUTION_CONFIG" | jq \
    --arg ver "${TARGET_VERSION}" \
    '.ViewerCertificate.MinimumProtocolVersion = $ver')

  # Write to temp file (AWS CLI doesn't accept JSON from stdin for this command)
  TMP_FILE=$(mktemp /tmp/cloudfront-config-XXXXXX.json)
  echo "$PATCHED_CONFIG" > "$TMP_FILE"

  if aws "${PROFILE_ARGS[@]+"${PROFILE_ARGS[@]}"}" \
      cloudfront update-distribution \
      --id "${dist_id}" \
      --distribution-config "file://${TMP_FILE}" \
      --if-match "${ETAG}" \
      --output json > /dev/null; then
    echo "  ✓ Updated ${dist_id} — deploying (this takes ~5 min, run list-distributions to check Status)"
    UPDATED=$((UPDATED + 1))
  else
    echo "  ✗ Failed to update ${dist_id}" >&2
    ERRORS=$((ERRORS + 1))
  fi

  rm -f "${TMP_FILE}"
done

echo ""
echo "Done. Check status with:"
echo "  aws cloudfront list-distributions --query 'DistributionList.Items[].{Id:Id,Status:Status,TLS:ViewerCertificate.MinimumProtocolVersion}' --output table"
