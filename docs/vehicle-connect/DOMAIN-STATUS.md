# Vehicle Connect — domain infrastructure and deployment status

**Verified:** 2026-11-29 (evening ET; read-only). **Host:** `https://connect.nexcortiq.us`. **Account:** `158961537080` (nexcortiq-prod, profile `rapid-cortex`).
Method: public DNS/HTTPS probes plus read-only AWS `describe`/`list`/`get` calls. Nothing was created, changed, uploaded, invalidated, or sent.
Companion: [DOMAIN-BOOTSTRAP.md](./DOMAIN-BOOTSTRAP.md) (design and rollback), `scripts/verify-vehicle-connect-domain.sh` (repeatable checks, 31/31 pass).

## Summary
| Area | Status |
|---|---|
| DNS | Pass: consistent on 4 public resolvers + system + all 4 authoritative servers |
| TLS | Pass: valid public chain, TLS 1.2/1.3 only, HSTS |
| Landing page | Live (`200`); deployed text is still "Coming Soon." — approved replacement text is committed in source but **not uploaded** |
| OAuth callback `/api/auth/tesla/callback` | Reserved and inert (static page, `no-store`); no code path reads query parameters |
| Tesla public key path | **Ready, not published** (`404` as expected); no key object exists in the bucket |
| Vehicle Connect flags | **All OFF** everywhere checked; no Vehicle Connect compute is deployed |
| Tesla / manufacturer API registration | Pending; nothing active |

## 1. DNS
| Resolver | A records for `connect.nexcortiq.us` |
|---|---|
| Cloudflare 1.1.1.1 | 13.32.230.17, .22, .70, .124 |
| Google 8.8.8.8 | same four |
| Quad9 9.9.9.9 | same four |
| OpenDNS 208.67.222.222 | same four |
| System resolver | same four |
| Authoritative (ns-1309.awsdns-35.org, ns-174.awsdns-21.com, ns-1857.awsdns-40.co.uk, ns-927.awsdns-51.net) | same four |

AAAA present (8 CloudFront IPv6 addresses via 1.1.1.1). Route 53 holds alias `A` and `AAAA` to `d1mxlga7vi6ukm.cloudfront.net` in zone `Z00184302UHOEJFOK6AEN`.
Zone `CAA`: `issue`/`issuewild` restricted to `amazon.com` and `amazontrust.com`; `iodef` to `security@nexcortiq.us`. **DNSSEC is not enabled** on `nexcortiq.us` (no DS record) — informational; see recommendations.

## 2. HTTPS and certificate
- Chain served (3 certs, verification OK, return code 0): `CN=*.nexcortiq.us` → `Amazon RSA 2048 S24` → `Amazon Root CA 1` (cross-signed to Starfield Services Root CA G2).
- Leaf: SANs `*.nexcortiq.us`, `*.rapidcortex.us`, `rapidcortex.us`, `nexcortiq.us`; CA:FALSE; valid 2026-11-20 to 2027-06-06. ACM cert `d1d21e0c-…` is `ISSUED`, `AMAZON_ISSUED`, renewal `ELIGIBLE`, in use by 2 resources (shared with the existing wildcard use; this stack references it, it did not create it).
- Protocols: TLS 1.0 and 1.1 rejected; TLS 1.2 and 1.3 accepted (viewer policy `TLSv1.2_2021`); HTTP/2 and HTTP/3 (`alt-svc: h3`).
- `http://` returns `301` to `https://`.
- Headers on `/`: HSTS (2 years, includeSubDomains), CSP `default-src 'none'`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, restrictive `Permissions-Policy`, `X-Robots-Tag: noindex, nofollow`.
- Note: responses carry CloudFront/S3 headers (`via`, `x-amz-cf-*`, `server: AmazonS3`). The manufacturer domain validator has not been run; if it rejects CDN-fronted hosts, use the fallback order in DOMAIN-BOOTSTRAP.md.

## 3. Reserved OAuth callback
`GET /api/auth/tesla/callback` → `200 text/html`, `Cache-Control: no-store`, body is the static "not enabled" page. `GET` with `?code=…&state=…` → same `200` (query ignored). `POST` → `404` (distribution allows `GET`/`HEAD` only). The route is a plain S3 object; there is no Lambda, CloudFront Function, or behavior behind it, so OAuth cannot be processed. It is a valid, stable URL to register as a redirect URI; it does nothing with the response.

## 4. Public key hosting
`GET /.well-known/appspecific/com.tesla.3p.public-key.pem` → `404` (`x-cache: Error from cloudfront`). Readiness verified:
- Path is within the single default behavior (no extra behaviors, functions, or Lambda@Edge); S3 bucket policy allows `s3:GetObject` on `/*` for this distribution only; Block Public Access fully on; versioning on; SSE-S3.
- The bucket contains exactly four objects (`index.html`, `404.html`, `assets/vc.css`, `api/auth/tesla/callback`); **no key, PEM, or `.well-known` object exists**, and no private key material is present.
- Publishing is a single guarded script, `scripts/vehicle-connect-publish-public-key.sh`, that refuses private keys and non-secp256r1 keys, checks the account, uploads with `application/x-pem-file` and a 5-minute cache, and invalidates only that path (404 pages are cached ~10–60 s, so allow a minute after publishing).
- **Not done and not authorized here:** key generation, private-key custody, and publishing. Those remain founder actions.

## 5. Feature flags
- **Deployed:** 468 Lambda functions scanned in `us-east-1`; **none** carries a `VEHICLE_CONNECT_*` or `TESLA_*` variable. The only Vehicle Connect stack is `rapid-cortex-vehicle-connect-domain` (no Lambdas, roles, tables, or secrets). No Vehicle Connect DynamoDB tables (the `rapid-cortex-transit-vehicles-dev` table is unrelated Transit), no Cognito participant pool, no `rapid-cortex/vehicle-connect/*` secrets.
- **Repo env files:** no `VEHICLE_CONNECT_*` / `TESLA_*` keys in `.env.example`, `.env.local`, `apps/web/.env.example`, `apps/web/.env.local`, `scripts/env-api-dev.sh`, or `scripts/env-api-staging.sh`. Unset means OFF.
- **Code defaults:** both the Phase 1 reader (`readVcFlags`, 19 tests pass) and the parallel workstream's reader default every flag to `false` unless exactly `true` or `1`.
- **Staging template:** pins SMS, live video, manufacturer location, native notifications, and all Tesla flags to `"false"` via `AllowedValues`; not deployed.
- **Not verifiable with the deploy user:** `guardduty:ListMalwareProtectionPlans` and `ssm:DescribeParameters` are denied, so GuardDuty plans and SSM parameters could not be listed. Nothing in this work creates either, and the template that would is not deployed.
- **Messaging:** the Pre-Arrival number `+13198358230` is `ACTIVE` and untouched; no Vehicle Connect origination identity exists.

## 6. Deployment status
| Item | State |
|---|---|
| Stack `rapid-cortex-vehicle-connect-domain` | `CREATE_COMPLETE` (created 2026-11-30 03:36 UTC) |
| Resources | Distribution `EQS8KAJS6RKVN` (Deployed, 0 invalidations in progress, no logging, no WAF), S3 `rapid-cortex-vc-landing-prod-158961537080`, response-headers policy, Route 53 `A`/`AAAA` |
| OAC | Existing `E1MB1CZ0FYN9M9` referenced, not modified (deploy user cannot create OACs) |
| Content | Uploaded 2026-11-30 03:40 UTC (original "Coming Soon" text) |
| Source vs deployed | Source `index.html` says "…currently in development." Upload pending approval (one S3 `PutObject`, cost $0; rollback = re-upload previous version, bucket is versioned) |
| Application stacks | None deployed. `infra/nested/stack-app-sam-vehicle-connect.yaml` is staging-only and unapplied |

Cost of the domain stack is small and mostly usage-based (CloudFront/S3 requests, one Route 53 query stream); no always-on compute.

## 7. Findings and recommendations
1. **Landing text mismatch (action: approve upload).** Deployed text differs from the approved wording.
2. **No logging on the distribution.** Consider S3/CloudFront standard logging before the host serves anything operational (tradeoff: logs contain IPs; set retention).
3. **No WAF** on the bootstrap distribution. Reasonable for a static page; required before the real portal/API sit behind this host.
4. **DNSSEC not enabled** for `nexcortiq.us`. Optional hardening; would affect the whole zone, so decide separately.
5. **Shared OAC and shared wildcard certificate.** Both work; dedicated ones are optional hardening (needs `cloudfront:CreateOriginAccessControl`).
6. **Domain stack uses `Environment: prod`.** It is a production host by design; the staging host `connect-staging.nexcortiq.us` has no infrastructure yet.
7. **Verifier updated** to accept either landing status text so it keeps passing before and after the upload.
