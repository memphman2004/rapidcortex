#!/usr/bin/env bash
# Surgical ZIP_BUNDLED restore for live Lambda functions that lost node_modules
# (lean build leaked into a ZIP_BUNDLED stack -> Runtime.ImportModuleError).
#
# Dry-run by default. Production Lambda code is only touched with --apply.
#
# Usage:
#   scripts/restore-bundled-lambda-code.sh --functions FILE --s3 BUCKET/KEY [--apply] [--out DIR]
#   scripts/restore-bundled-lambda-code.sh --stack STACK_NAME --s3 BUCKET/KEY [--apply]
#   scripts/restore-bundled-lambda-code.sh --audit            # list live functions with a lean, layer-less ZIP
#
# Per function (--apply):
#   1. verify the handler file exists in the bundled zip (skip + report otherwise)
#   2. save rollback metadata (current CodeSha256, size, layers, handler) to --out
#   3. clear attached layers when bundling (bundle + 39 MB layer exceeds 250 MB unzipped)
#   4. update-function-code from S3, wait for LastUpdateStatus=Successful
#
# Rollback: the pre-change zip for each distinct CodeSha256 is downloaded to --out/rollback/
# before any change; restore with `aws lambda update-function-code --zip-file fileb://...`.
#
# Env: AWS_PROFILE must resolve to account 158961537080 (nexcortiq-prod) — enforced.
set -euo pipefail

EXPECTED_ACCOUNT="158961537080"
LEAN_SIZE="${LEAN_CODE_SIZE:-6572059}"   # known lean artifact size; override with LEAN_CODE_SIZE
REGION="${AWS_REGION:-us-east-1}"
APPLY=0; FUNCTIONS_FILE=""; STACK=""; S3=""; OUT=""; AUDIT=0; FORCE=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --functions) FUNCTIONS_FILE="$2"; shift 2 ;;
    --stack) STACK="$2"; shift 2 ;;
    --s3) S3="$2"; shift 2 ;;
    --out) OUT="$2"; shift 2 ;;
    --apply) APPLY=1; shift ;;
    --audit) AUDIT=1; shift ;;
    --force) FORCE=1; shift ;;   # also touch functions whose CodeSize != lean size
    -h|--help) sed -n 2,26p "$0"; exit 0 ;;
    *) echo "Unknown arg: $1" >&2; exit 64 ;;
  esac
done

export AWS_DEFAULT_REGION="${REGION}"
acct="$(aws sts get-caller-identity --query Account --output text)"
if [[ "${acct}" != "${EXPECTED_ACCOUNT}" ]]; then
  echo "STOP: AWS account is ${acct}, expected ${EXPECTED_ACCOUNT} (nexcortiq-prod)." >&2
  exit 1
fi

if [[ "${AUDIT}" == "1" ]]; then
  aws lambda list-functions --max-items 3000 \
    --query "Functions[?CodeSize==\`${LEAN_SIZE}\` && length(Layers||\`[]\`)==\`0\` && starts_with(FunctionName,'rapid-cortex')].FunctionName" \
    --output text | tr '\t' '\n' | sort
  exit 0
fi

[[ -n "${S3}" ]] || { echo "--s3 BUCKET/KEY required" >&2; exit 64; }
BUCKET="${S3%%/*}"; KEY="${S3#*/}"
OUT="${OUT:-/tmp/rc-lambda-restore-$(date +%Y%m%d-%H%M%S)}"
mkdir -p "${OUT}/rollback"
LIST="${OUT}/functions.txt"

if [[ -n "${STACK}" ]]; then
  aws cloudformation describe-stack-resources --stack-name "${STACK}" \
    --query "StackResources[?ResourceType=='AWS::Lambda::Function'].PhysicalResourceId" --output text | tr '\t' '\n' | sort > "${LIST}"
elif [[ -n "${FUNCTIONS_FILE}" ]]; then
  sort -u "${FUNCTIONS_FILE}" > "${LIST}"
else
  echo "--functions FILE or --stack NAME required" >&2; exit 64
fi

echo "Mode: $([[ ${APPLY} == 1 ]] && echo APPLY || echo DRY-RUN)   functions: $(wc -l < "${LIST}" | tr -d ' ')   out: ${OUT}"
aws s3 cp "s3://${BUCKET}/${KEY}" "${OUT}/bundled.zip" --quiet
unzip -p "${OUT}/bundled.zip" 'node_modules/jose/package.json' >/dev/null 2>&1 || { echo "STOP: bundled zip has no node_modules/jose" >&2; exit 1; }
unzip -l "${OUT}/bundled.zip" | awk '{print $4}' | grep -E '^dist/.*\.js$' > "${OUT}/zip-files.txt"

ok=0; skipped=0; failed=0
while read -r fn; do
  [[ -n "${fn}" ]] || continue
  read -r handler size sha nlayers < <(aws lambda get-function-configuration --function-name "${fn}" \
    --query '[Handler,CodeSize,CodeSha256,length(Layers||`[]`)]' --output text)
  if [[ "${size}" != "${LEAN_SIZE}" && "${FORCE}" != "1" ]]; then
    echo "SKIP  ${fn}: CodeSize ${size} is not the lean artifact (use --force to override)"; skipped=$((skipped+1)); continue
  fi
  if ! grep -qxF "${handler%.*}.js" "${OUT}/zip-files.txt"; then
    echo "SKIP  ${fn}: handler ${handler} not present in bundled zip"; skipped=$((skipped+1)); continue
  fi
  if [[ "${APPLY}" != "1" ]]; then
    echo "WOULD ${fn}  handler=${handler} layers=${nlayers} size=${size}"; ok=$((ok+1)); continue
  fi
  rb="${OUT}/rollback/$(printf '%s' "${sha}" | tr '/+=' '___').zip"
  if [[ ! -s "${rb}" ]]; then
    loc="$(aws lambda get-function --function-name "${fn}" --query 'Code.Location' --output text)"
    curl -fsS -o "${rb}" "${loc}" || { echo "FAIL  ${fn}: could not save rollback zip; not touching" >&2; failed=$((failed+1)); continue; }
  fi
  printf '%s\t%s\t%s\t%s\t%s\n' "${fn}" "${handler}" "${size}" "${sha}" "${nlayers}" >> "${OUT}/rollback/functions.tsv"
  aws lambda get-function-configuration --function-name "${fn}" --query 'Layers[].Arn' --output json > "${OUT}/rollback/${fn}.layers.json"
  if [[ "${nlayers}" != "0" ]]; then
    aws lambda update-function-configuration --function-name "${fn}" --layers '[]' >/dev/null
    aws lambda wait function-updated-v2 --function-name "${fn}"
  fi
  if aws lambda update-function-code --function-name "${fn}" --s3-bucket "${BUCKET}" --s3-key "${KEY}" >/dev/null \
     && aws lambda wait function-updated-v2 --function-name "${fn}"; then
    echo "OK    ${fn}"; ok=$((ok+1))
  else
    echo "FAIL  ${fn}" >&2; failed=$((failed+1))
  fi
done < "${LIST}"

echo "Done: ${ok} $([[ ${APPLY} == 1 ]] && echo updated || echo would-update), ${skipped} skipped, ${failed} failed. Rollback data: ${OUT}/rollback"
[[ "${failed}" == "0" ]]
