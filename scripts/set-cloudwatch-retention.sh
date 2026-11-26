#!/usr/bin/env bash
# set-cloudwatch-retention.sh — SEC-LOG-001 remediation
# Sets RetentionInDays=365 on all NexCort iQ Lambda and ECS log groups that have no retention policy.
#
# CJIS Security Policy §5.4.3 requires audit logs be retained for a minimum of 1 year.
# 419 log groups were found with no retention — running this after every deploy ensures compliance.
#
# Usage:
#   bash scripts/set-cloudwatch-retention.sh [dry-run]
#
# Options:
#   dry-run   Print log groups that would be updated without making changes.
#
# Prerequisites: AWS CLI, correct profile / credentials.
set -euo pipefail

RETENTION_DAYS=365
DRY_RUN="${1:-}"
REGION="${AWS_DEFAULT_REGION:-us-east-1}"
PROFILE_ARGS=()
[[ -n "${AWS_PROFILE:-}" ]] && PROFILE_ARGS=(--profile "${AWS_PROFILE}")

# Prefixes to match — covers Lambda auto-created groups and ECS task log groups.
LOG_PREFIXES=(
  "/aws/lambda/rapid-cortex-"
  "/ecs/rapid-cortex/"
  "/aws/lambda/nexcort-"
)

TOTAL_UPDATED=0
TOTAL_SKIPPED=0
TOTAL_ERRORS=0

set_retention_for_prefix() {
  local prefix="$1"
  local next_token=""
  local page=0

  while true; do
    page=$((page + 1))
    local list_args=(logs describe-log-groups
      --log-group-name-prefix "${prefix}"
      --region "${REGION}"
      --query "logGroups[?retentionInDays==\`null\`].logGroupName"
      --output text
    )
    [[ -n "$next_token" ]] && list_args+=(--next-token "${next_token}")

    local names
    names=$(aws "${PROFILE_ARGS[@]+"${PROFILE_ARGS[@]}"}" "${list_args[@]}" 2>/dev/null || true)

    while IFS=$'\t' read -r name; do
      [[ -z "$name" ]] && continue
      if [[ "$DRY_RUN" == "dry-run" ]]; then
        echo "  [dry-run] would set retention=${RETENTION_DAYS} on: ${name}"
        TOTAL_SKIPPED=$((TOTAL_SKIPPED + 1))
      else
        if aws "${PROFILE_ARGS[@]+"${PROFILE_ARGS[@]}"}" logs put-retention-policy \
            --log-group-name "${name}" \
            --retention-in-days "${RETENTION_DAYS}" \
            --region "${REGION}" 2>/dev/null; then
          echo "  ✓ ${name}"
          TOTAL_UPDATED=$((TOTAL_UPDATED + 1))
        else
          echo "  ✗ failed: ${name}" >&2
          TOTAL_ERRORS=$((TOTAL_ERRORS + 1))
        fi
      fi
    done <<< "$names"

    # Check for pagination token
    local token_args=(logs describe-log-groups
      --log-group-name-prefix "${prefix}"
      --region "${REGION}"
      --query "nextToken"
      --output text
    )
    [[ -n "$next_token" ]] && token_args+=(--next-token "${next_token}")
    next_token=$(aws "${PROFILE_ARGS[@]+"${PROFILE_ARGS[@]}"}" "${token_args[@]}" 2>/dev/null || true)
    [[ "$next_token" == "None" || -z "$next_token" ]] && break
  done
}

echo "==> Setting CloudWatch log retention (${RETENTION_DAYS}d) on NexCort iQ log groups"
echo "    Region: ${REGION}  |  dry-run: ${DRY_RUN:-false}"
echo ""

for prefix in "${LOG_PREFIXES[@]}"; do
  echo "--- Prefix: ${prefix}"
  set_retention_for_prefix "${prefix}"
done

echo ""
if [[ "$DRY_RUN" == "dry-run" ]]; then
  echo "Dry-run complete. ${TOTAL_SKIPPED} log group(s) would be updated."
else
  echo "Done. Updated: ${TOTAL_UPDATED}  Errors: ${TOTAL_ERRORS}"
  if [[ "${TOTAL_ERRORS}" -gt 0 ]]; then
    echo "WARN: ${TOTAL_ERRORS} log group(s) failed to update — check IAM permissions." >&2
  fi
fi
