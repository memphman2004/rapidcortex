#!/usr/bin/env bash
# Decodes server-shaped JSON (packages/shared responder schemas) with the iOS Field DTOs and
# checks the batch-sync request wire format. Runs on the host Mac; no simulator required.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="$(mktemp -d)"
swiftc -o "$OUT/field-contract-check" \
  RapidCortexField/FieldResponderModels.swift \
  scripts/field-contract-check/main.swift
"$OUT/field-contract-check" | tee "$OUT/result.txt"
! grep -q '^FAIL' "$OUT/result.txt"
