# Lambda container images (opt-in)

Default compute remains Lambda ZIP (`ZIP_BUNDLED` / `ZIP_LAYERED`, see `infra/lambda-deploy-strategies.yaml`).
Use a container image only when a function genuinely needs it: native/ML dependencies (OpenCV, NumPy,
amazon-transcribe), or code + deps that cannot fit the 250 MB unzipped ZIP limit. Images allow up to 10 GB.
Do **not** mass-migrate: a ZIP function cannot be converted in place, so each migration is a new function
resource (`PackageType: Image`) plus a route/alias cutover.

First candidate: Rapid Vision Python workers on `stack-app-sam-6.yaml` (see `Dockerfile.python-vision`).
Other candidates (large `AppSam6` functions) should be measured by `scripts/check-lambda-package-limits.py` first.

## ECR repository requirements

| Setting | Value |
|---|---|
| Name | `rapid-cortex/lambda/{service}` (one repo per service) |
| Scan on push | enabled (`ScanOnPush: true`); block promotion on CRITICAL findings |
| Tag mutability | `IMMUTABLE` — tag by git SHA (`{service}-{sha}`), never `latest` |
| Encryption | KMS / AES-256 (default), repository policy limited to this account (158961537080) |
| Lifecycle | keep the last 20 tagged images **and every digest currently referenced by a live function alias** |
| Deletion | `DeletionPolicy: Retain` in CloudFormation |

Deploy by **digest** (`ImageUri: …@sha256:…`), not by tag, so a function cannot drift.

## Rollback

1. Before each deploy record the live digest: `aws lambda get-function --function-name F --query 'Code.ImageUri'`.
2. Keep that digest out of lifecycle expiry until the new version has run clean for one release.
3. Roll back with `aws lambda update-function-code --function-name F --image-uri <previous-digest-uri>` and verify with a smoke invoke.
4. Use Lambda versions + a `live` alias with `AutoPublishAlias` so traffic shifts are reversible without a rebuild.

## Checklist before enabling a function as an image

- [ ] Function listed under `CONTAINER_IMAGE` in `infra/lambda-deploy-strategies.yaml` with `status: migrated`
- [ ] Image builds for the function's architecture (`x86_64` today) and `node -e "require('jose')"` passes in the build
- [ ] Mock/dev env flags preserved (`BEDROCK_MOCK`, `VISION_TRANSCRIPT_MOCK=true` until the browser E2E smoke passes)
- [ ] IAM unchanged (no wildcard resources) and Secrets Manager ARNs still passed as parameters
- [ ] Dev validated first; no production deploy without explicit authorization
