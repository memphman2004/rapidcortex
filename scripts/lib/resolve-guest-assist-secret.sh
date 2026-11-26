#!/usr/bin/env bash
# Resolve GUEST_ASSIST_SESSION_SECRET from Secrets Manager when only the ARN is set.
# Sourced by env-api-*.sh / env-web-ssr-*.sh / deploy helpers. Never commit the secret value.
#
# Usage (after exporting GUEST_ASSIST_SESSION_SECRET_ARN):
#   source scripts/lib/resolve-guest-assist-secret.sh
#
# If GUEST_ASSIST_SESSION_SECRET is already set (e.g. CI inject), this is a no-op.

if [[ -n "${GUEST_ASSIST_SESSION_SECRET:-}" ]]; then
  return 0 2>/dev/null || true
fi

_ga_arn="${GUEST_ASSIST_SESSION_SECRET_ARN:-}"
if [[ -z "${_ga_arn}" ]]; then
  unset _ga_arn
  return 0 2>/dev/null || true
fi

if ! command -v aws >/dev/null 2>&1; then
  echo "resolve-guest-assist-secret: aws CLI required to load GUEST_ASSIST_SESSION_SECRET_ARN" >&2
  unset _ga_arn
  return 1 2>/dev/null || exit 1
fi

_ga_val="$(
  aws secretsmanager get-secret-value \
    --secret-id "${_ga_arn}" \
    --region "${AWS_REGION:-us-east-1}" \
    --query SecretString \
    --output text 2>/dev/null
)" || true

if [[ -z "${_ga_val}" || "${_ga_val}" == "None" ]]; then
  echo "resolve-guest-assist-secret: failed to read ${_ga_arn}" >&2
  unset _ga_arn _ga_val
  return 1 2>/dev/null || exit 1
fi

# Support raw string or JSON { "secret": "…" } / { "apiKey": "…" }
if [[ "${_ga_val}" == \{* ]]; then
  _ga_parsed="$(
    printf '%s' "${_ga_val}" | python3 -c '
import json,sys
o=json.load(sys.stdin)
for k in ("secret","apiKey","GUEST_ASSIST_SESSION_SECRET","value"):
  v=o.get(k)
  if isinstance(v,str) and v.strip():
    print(v.strip()); raise SystemExit
print("")
' 2>/dev/null
  )"
  if [[ -n "${_ga_parsed}" ]]; then
    _ga_val="${_ga_parsed}"
  fi
  unset _ga_parsed
fi

export GUEST_ASSIST_SESSION_SECRET="${_ga_val}"
unset _ga_arn _ga_val
