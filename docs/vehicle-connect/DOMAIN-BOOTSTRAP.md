# Vehicle Connect — public domain bootstrap (non-operational)

Founder-authorized limited deployment (2026-11-29) to satisfy manufacturer developer-portal domain validation.

- Host: `https://connect.nexcortiq.us` (no manufacturer trademark, no hyphen, own CA-validated certificate, own CloudFront distribution — not a shared/proxy domain).
- Stack: `rapid-cortex-vehicle-connect-domain` (us-east-1, account 158961537080), template `infra/vehicle-connect-domain.yaml`.
  Stack name must match `rapid-cortex-*` (deploy IAM user policy scope).
- Resources: private S3 bucket (`rapid-cortex-vc-landing-prod-<acct>`, Retain, versioned, SSE-S3, BPA on), CloudFront distribution (GET/HEAD only, TLS 1.2+, HTTP/2+3, PriceClass_100, no logging/WAF), response-headers policy (HSTS, CSP `default-src 'none'`, nosniff, DENY framing, no-referrer, Permissions-Policy, noindex), Route 53 alias A/AAAA.
- Certificate: reuses the existing ISSUED ACM `*.nexcortiq.us` wildcard (covers the host; auto-renews via existing DNS validation). No new certificate was requested. A dedicated single-name cert is an optional later hardening.
- OAC: references existing OAC `E1MB1CZ0FYN9M9` (created by `rapid-cortex-downloads-prod`) because the deploy user cannot create OACs. Bucket policy trusts only this stack's distribution. Replace with a dedicated OAC in place when permitted.
- Reserved OAuth callback: static S3 object `api/auth/tesla/callback` (200, `no-store`, "Authorization is not enabled"). No code reads the query string; OAuth processing does not exist.
- Public key: `/.well-known/appspecific/com.tesla.3p.public-key.pem` is **not published**. After the founder generates the key pair (private key to Secrets Manager under `rapid-cortex/vehicle-connect/*`, never in the repo), run `scripts/vehicle-connect-publish-public-key.sh <public.pem>` (refuses private keys / non-secp256r1).
- Verify: `scripts/verify-vehicle-connect-domain.sh`.
- Not touched: marketing distribution, existing zone records, CAD/agency auth, feature flags (all Vehicle Connect flags remain OFF), Pinpoint, Cognito.

## If the manufacturer validator still rejects the host (CDN/reverse-proxy suspicion)
Responses carry CloudFront headers (`via`, `x-amz-cf-*`). Fallbacks, in order: (1) dedicated single-name ACM cert; (2) ALB with fixed-response rules and ACM cert (no CDN); (3) API Gateway HTTP API custom domain; (4) NLB TCP passthrough. All require the same Route 53 record swap.

## Rollback
Delete the stack (bucket is Retain; empty/delete it separately). No other resource depends on it.
