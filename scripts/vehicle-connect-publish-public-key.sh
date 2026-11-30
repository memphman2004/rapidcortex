#!/usr/bin/env bash
# Publish the manufacturer PUBLIC key at
#   https://connect.nexcortiq.us/.well-known/appspecific/com.tesla.3p.public-key.pem
#
# Safety:
#   - Refuses anything containing a PRIVATE key block.
#   - Requires an EC secp256r1 (prime256v1) public key.
#   - Never reads, generates, stores, or prints private keys. Key generation and private-key custody
#     are the founder's decision (store the private key in Secrets Manager under
#     rapid-cortex/vehicle-connect/*, never in the repo).
#   - Not run automatically. Requires AWS_PROFILE=rapid-cortex / account 158961537080.
#
# Usage: scripts/vehicle-connect-publish-public-key.sh /path/to/public-key.pem
set -euo pipefail

PEM="${1:-}"
[[ -n "$PEM" && -f "$PEM" ]] || { echo "usage: $0 <public-key.pem>" >&2; exit 2; }

if grep -q "PRIVATE KEY" "$PEM"; then
  echo "REFUSING: file contains a private key block. Provide the public key only." >&2
  exit 3
fi
grep -q "BEGIN PUBLIC KEY" "$PEM" || { echo "REFUSING: not a PEM public key." >&2; exit 3; }

CURVE="$(openssl pkey -pubin -in "$PEM" -text -noout 2>/dev/null | awk '/ASN1 OID|NIST CURVE/ {print}' | tr '\n' ' ')"
echo "$CURVE" | grep -qi "prime256v1" || { echo "REFUSING: key is not secp256r1 (prime256v1). Got: $CURVE" >&2; exit 3; }

ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
[[ "$ACCOUNT" == "158961537080" ]] || { echo "REFUSING: wrong AWS account ($ACCOUNT)." >&2; exit 4; }

REGION=us-east-1
STACK=rapid-cortex-vehicle-connect-domain
BUCKET="$(aws cloudformation describe-stacks --region "$REGION" --stack-name "$STACK" --query "Stacks[0].Outputs[?OutputKey=='LandingBucketName'].OutputValue" --output text)"
DIST="$(aws cloudformation describe-stacks --region "$REGION" --stack-name "$STACK" --query "Stacks[0].Outputs[?OutputKey=='DistributionId'].OutputValue" --output text)"
KEY=".well-known/appspecific/com.tesla.3p.public-key.pem"

aws s3 cp "$PEM" "s3://$BUCKET/$KEY" \
  --content-type "application/x-pem-file" \
  --cache-control "public, max-age=300" \
  --sse AES256
aws cloudfront create-invalidation --distribution-id "$DIST" --paths "/$KEY" >/dev/null
echo "Published public key to https://connect.nexcortiq.us/$KEY (fingerprint below)"
openssl pkey -pubin -in "$PEM" -outform DER | openssl dgst -sha256
