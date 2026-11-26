#!/usr/bin/env bash
# Per-stack Lambda packaging strategy (ZIP_LAYERED / ZIP_BUNDLED / CONTAINER_IMAGE).
# Source from deploy.sh. Never export SAM_LEAN_BUILD=0: the Makefile treats any
# non-empty value as lean, so ZIP_BUNDLED stacks must fully unset the variable.
#
# shellcheck disable=SC2034

_RC_STRATEGY_LIB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
_RC_STRATEGY_PY="${_RC_STRATEGY_LIB_DIR}/lambda_strategy_manifest.py"

_rc_strategy_manifest_path() {
  if [[ -n "${RC_LAMBDA_STRATEGY_MANIFEST:-}" && -f "${RC_LAMBDA_STRATEGY_MANIFEST}" ]]; then
    echo "${RC_LAMBDA_STRATEGY_MANIFEST}"
    return 0
  fi
  echo "${_RC_STRATEGY_LIB_DIR}/../../infra/lambda-deploy-strategies.yaml"
}

# Print strategy for a logical stack name, template basename, or physical stack name.
# Exit 2 + "UNKNOWN" when not in the manifest.
rc_lookup_lambda_strategy() {
  local key="${1:?stack or template name required}"
  local manifest
  manifest="$(_rc_strategy_manifest_path)"
  if [[ ! -f "${manifest}" ]]; then
    echo "ERROR: strategy manifest missing: ${manifest}" >&2
    return 1
  fi
  python3 "${_RC_STRATEGY_PY}" lookup "${manifest}" "${key}"
}

# Apply env for a stack/template. ZIP_BUNDLED -> unset lean; ZIP_LAYERED -> lean=1.
# Unknown stacks fail closed to ZIP_LAYERED only if RC_LAMBDA_UNKNOWN_STRATEGY=layered;
# default is an error so a new stack must be registered deliberately.
rc_apply_lambda_strategy() {
  local key="${1:?}"
  local strategy rc=0
  strategy="$(rc_lookup_lambda_strategy "${key}" 2>/dev/null)" || rc=$?
  if [[ ${rc} -ne 0 || -z "${strategy}" || "${strategy}" == "UNKNOWN" ]]; then
    if [[ "${RC_LAMBDA_UNKNOWN_STRATEGY:-}" == "layered" ]]; then
      echo "WARN: no strategy for '${key}' — using ZIP_LAYERED" >&2
      strategy="ZIP_LAYERED"
    else
      echo "ERROR: '${key}' not registered in infra/lambda-deploy-strategies.yaml" >&2
      echo "       Register it, or set RC_LAMBDA_UNKNOWN_STRATEGY=layered to override once." >&2
      return 1
    fi
  fi

  export RC_LAMBDA_ACTIVE_STRATEGY="${strategy}"
  export RC_LAMBDA_ACTIVE_STACK_KEY="${key}"
  unset SAM4_LEAN_BUILD RC_LAMBDA_PATH_AWARE_LEAN

  case "${strategy}" in
    ZIP_BUNDLED)
      unset SAM_LEAN_BUILD
      echo "Lambda strategy ${key}: ZIP_BUNDLED (SAM_LEAN_BUILD unset)" >&2
      ;;
    ZIP_LAYERED)
      export SAM_LEAN_BUILD=1
      echo "Lambda strategy ${key}: ZIP_LAYERED (SAM_LEAN_BUILD=1)" >&2
      ;;
    CONTAINER_IMAGE)
      # Candidates keep building as layered ZIP until the function is migrated.
      export SAM_LEAN_BUILD=1
      echo "Lambda strategy ${key}: CONTAINER_IMAGE candidate — building ZIP_LAYERED until migrated" >&2
      ;;
    *)
      echo "ERROR: unknown strategy '${strategy}' for ${key}" >&2
      return 1
      ;;
  esac
}

# Full-tree builds mix bundled and layered stacks in one `sam build`. Drop any
# global lean flag and let the Makefile decide per artifact path.
rc_prepare_full_tree_lambda_build_env() {
  if [[ -n "${SAM_LEAN_BUILD:-}${SAM4_LEAN_BUILD:-}" ]]; then
    echo "WARN: ignoring global SAM_LEAN_BUILD='${SAM_LEAN_BUILD:-}' SAM4_LEAN_BUILD='${SAM4_LEAN_BUILD:-}' — per-stack strategy owns lean (see infra/lambda-deploy-strategies.yaml)" >&2
  fi
  unset SAM_LEAN_BUILD SAM4_LEAN_BUILD
  export RC_LAMBDA_PATH_AWARE_LEAN=1
  echo "Full-tree Lambda build: path-aware lean (ZIP_BUNDLED stacks always include node_modules)" >&2
}

# Exit 0 if the path belongs to a ZIP_BUNDLED stack.
rc_artifacts_require_bundle() {
  local path="${1:-${ARTIFACTS_DIR:-}}"
  python3 "${_RC_STRATEGY_PY}" bundled-path "$(_rc_strategy_manifest_path)" "${path}"
}
