#!/usr/bin/env bash
# Authorized EC secp256r1 (prime256v1) Key-Pair Generator for Tesla Fleet API
#
# Generates a NIST P-256 (`prime256v1` / `secp256r1`) key pair required by Tesla Fleet API for:
#   - Public key hosting at `https://connect.nexcortiq.us/.well-known/appspecific/com.tesla.3p.public-key.pem`
#   - Partner registration (`POST /api/1/partner_accounts`)
#   - Future Virtual Key pairing (`https://tesla.com/_ak/connect.nexcortiq.us`)
#
# Safety guarantees:
#   1. NEVER executed automatically during build, test, or deploy.
#   2. Private key is generated inside a `0700` temporary directory, wiped on EXIT, and NEVER
#      printed to stdout or written into the repository.
#   3. Live Secrets Manager write requires `--store-in-secrets-manager --i-have-founder-authorization`
#      AND verifies AWS Account `158961537080` (`nexcortiq-prod`, never `621957412915`).
#   4. Supports `--dry-run-verify` for local offline cryptographic verification with zero AWS calls.
#
# Usage:
#   # Offline verification only (no AWS calls, no persistent files):
#   bash scripts/bootstrap-tesla-fleet-keypair.sh --dry-run-verify
#
#   # Authorized generation + Secrets Manager storage + public PEM export for S3 publish:
#   AWS_PROFILE=rapid-cortex bash scripts/bootstrap-tesla-fleet-keypair.sh \
#     --store-in-secrets-manager \
#     --i-have-founder-authorization \
#     --stage staging \
#     --export-public-key /tmp/tesla-com.tesla.3p.public-key.pem
set -euo pipefail

MODE=""
AUTHORIZED="0"
STAGE="staging"
REGION="us-east-1"
EXPORT_PUBLIC_PATH=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run-verify)
      MODE="dry-run"
      shift
      ;;
    --store-in-secrets-manager)
      MODE="store"
      shift
      ;;
    --i-have-founder-authorization)
      AUTHORIZED="1"
      shift
      ;;
    --stage)
      STAGE="${2:-}"
      shift 2
      ;;
    --export-public-key)
      EXPORT_PUBLIC_PATH="${2:-}"
      shift 2
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 2
      ;;
  esac
done

if [[ -z "$MODE" ]]; then
  echo "Refusing to run without explicit mode (--dry-run-verify or --store-in-secrets-manager)." >&2
  exit 2
fi

case "$STAGE" in
  staging|dev|prod|pilot) ;;
  *)
    echo "Invalid --stage '$STAGE' (expected staging|dev|prod|pilot)." >&2
    exit 2
    ;;
esac

if [[ -n "$EXPORT_PUBLIC_PATH" ]]; then
  REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
  ABS_EXPORT="$(python3 -c 'import os,sys; print(os.path.abspath(sys.argv[1]))' "$EXPORT_PUBLIC_PATH")"
  if [[ "$ABS_EXPORT" == "$REPO_ROOT"* ]]; then
    echo "REFUSING: --export-public-key must point outside the git repository ($REPO_ROOT)." >&2
    exit 3
  fi
fi

WORK_DIR="$(mktemp -d)"
chmod 700 "$WORK_DIR"
cleanup() {
  if [[ -d "$WORK_DIR" ]]; then
    rm -f "$WORK_DIR"/* 2>/dev/null || true
    rmdir "$WORK_DIR" 2>/dev/null || true
  fi
}
trap cleanup EXIT

PRIV_RAW="$WORK_DIR/ec-sec1.pem"
PRIV_PKCS8="$WORK_DIR/private-pkcs8.pem"
PUB_PEM="$WORK_DIR/com.tesla.3p.public-key.pem"
SIG_BIN="$WORK_DIR/probe.sig"
MSG_FILE="$WORK_DIR/probe.msg"

# 1. Generate EC prime256v1 (secp256r1) key pair and convert private key to PKCS#8 PEM
openssl ecparam -name prime256v1 -genkey -noout -out "$PRIV_RAW"
openssl pkcs8 -topk8 -nocrypt -in "$PRIV_RAW" -out "$PRIV_PKCS8"
openssl ec -in "$PRIV_PKCS8" -pubout -out "$PUB_PEM" 2>/dev/null
chmod 600 "$PRIV_RAW" "$PRIV_PKCS8" "$PUB_PEM"

# 2. Verify curve is strictly prime256v1 / secp256r1 and no private material leaked into public PEM
if grep -q "PRIVATE KEY" "$PUB_PEM"; then
  echo "FATAL: public PEM unexpectedly contains PRIVATE KEY marker." >&2
  exit 4
fi
CURVE_CHECK="$(openssl pkey -pubin -in "$PUB_PEM" -text -noout | awk '/ASN1 OID|NIST CURVE/ {print}' | tr '\n' ' ')"
if ! echo "$CURVE_CHECK" | grep -qi "prime256v1"; then
  echo "FATAL: generated key is not prime256v1 (got: $CURVE_CHECK)." >&2
  exit 4
fi

# 3. Verify ECDSA SHA-256 sign/verify round-trip
printf 'nexcortiq-tesla-fleet-keypair-probe' > "$MSG_FILE"
openssl dgst -sha256 -sign "$PRIV_PKCS8" -out "$SIG_BIN" "$MSG_FILE"
openssl dgst -sha256 -verify "$PUB_PEM" -signature "$SIG_BIN" "$MSG_FILE" >/dev/null

KEY_ID="tesla-ec-p256-$(date -u +%Y%m%dT%H%M%SZ)"
CREATED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
PUB_SHA256="$(openssl pkey -pubin -in "$PUB_PEM" -outform DER | openssl dgst -sha256 | awk '{print $NF}')"

if [[ "$MODE" == "dry-run" ]]; then
  echo "DRY-RUN PASS: Generated & verified ephemeral EC prime256v1 (secp256r1) key pair."
  echo "  keyId:              $KEY_ID"
  echo "  curve:              prime256v1 (secp256r1 / P-256)"
  echo "  publicKeySha256Der: $PUB_SHA256"
  echo "  AWS calls made:     0 (ephemeral key wiped on exit)"
  exit 0
fi

if [[ "$AUTHORIZED" != "1" ]]; then
  echo "REFUSING: --store-in-secrets-manager requires --i-have-founder-authorization." >&2
  exit 5
fi

ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
if [[ "$ACCOUNT_ID" != "158961537080" ]]; then
  echo "REFUSING: Active AWS account is '$ACCOUNT_ID' — expected 158961537080 (nexcortiq-prod)." >&2
  exit 6
fi

SECRET_ID="rapid-cortex/vehicle-connect/tesla-ec-keypair-${STAGE}"
PAYLOAD_JSON="$WORK_DIR/secret-payload.json"
chmod 600 "$PAYLOAD_JSON"

python3 - "$KEY_ID" "$CREATED_AT" "$PUB_PEM" "$PRIV_PKCS8" "$PAYLOAD_JSON" <<'PY'
import json, sys

key_id, created_at, pub_path, priv_path, out_path = sys.argv[1:6]
with open(pub_path, "r", encoding="utf-8") as f:
    pub_pem = f.read()
with open(priv_path, "r", encoding="utf-8") as f:
    priv_pem = f.read()

payload = {
    "activeKid": key_id,
    "curve": "prime256v1",
    "publicKeyPem": pub_pem,
    "privateKeyPem": priv_pem,
    "createdAt": created_at,
}
with open(out_path, "w", encoding="utf-8") as f:
    json.dump(payload, f)
PY

aws secretsmanager put-secret-value \
  --region "$REGION" \
  --secret-id "$SECRET_ID" \
  --secret-string "file://$PAYLOAD_JSON" >/dev/null

if [[ -n "$EXPORT_PUBLIC_PATH" ]]; then
  cp "$PUB_PEM" "$EXPORT_PUBLIC_PATH"
  chmod 644 "$EXPORT_PUBLIC_PATH"
  echo "Exported PUBLIC key only to: $EXPORT_PUBLIC_PATH"
  echo "To publish to https://connect.nexcortiq.us/.well-known/appspecific/com.tesla.3p.public-key.pem when approved:"
  echo "  AWS_PROFILE=rapid-cortex bash scripts/vehicle-connect-publish-public-key.sh \"$EXPORT_PUBLIC_PATH\""
fi

echo "STORED EC prime256v1 key pair in Secrets Manager: $SECRET_ID"
echo "  keyId:              $KEY_ID"
echo "  publicKeySha256Der: $PUB_SHA256"
