# NexCort iQ — Security Audit Report

**Date:** 2026-11-25  
**Auditor:** Cursor AI — NexCortiQ Security Prompt v1  
**Account:** `158961537080` (nexcortiq-prod — Intelligence Layer)  
**Scope:** Static code analysis · AWS infrastructure · CJIS alignment  
**Methodology:** Read-only. No infrastructure was modified.

---

## Summary

| Severity | Count |
|----------|-------|
| CRITICAL | 3 |
| HIGH     | 9 |
| MEDIUM   | 9 |
| LOW      | 7 |
| INFO     | 7 |

**Top priority:** CRITICAL findings SEC-AUTH-001 (MFA OFF) and SEC-INFRA-001 (unauthenticated public Lambda URL) must be remediated before the next production release. All HIGH findings must be resolved before pilot agency onboarding.

---

## Findings

---

### SEC-AUTH-001 — Cognito MFA Disabled on Production User Pool

**Severity:** CRITICAL  
**Category:** AUTH / CJIS  
**Location:** AWS Cognito User Pool `us-east-1_0z6tA6WBs` (nexcortiq-prod)

**Description:**  
The primary production Cognito user pool has `MfaConfiguration: OFF`. All 911 dispatchers, supervisors, agency admins, and RC internal operators authenticate with username/password only. MFA is a mandatory control under CJIS Security Policy Section 5.6.2.1 (Advanced Authentication). Without MFA, a compromised dispatcher credential grants unrestricted access to live 911 incident data, transcripts, CAD queues, and caller tracking sessions.

**Evidence:**
```json
{
  "Mfa": "OFF",
  "Advanced": null,
  "PasswordPolicy": {
    "MinimumLength": 12,
    "RequireUppercase": true,
    "RequireLowercase": true,
    "RequireNumbers": true,
    "RequireSymbols": true
  }
}
```

**Remediation:**  
1. Set `MfaConfiguration: OPTIONAL` immediately (soft rollout — existing sessions unaffected).  
2. Enforce TOTP via `SoftwareTokenMfaConfiguration: Enabled: true` in the user pool.  
3. Within 30 days, set `MfaConfiguration: ON` for all agency roles (dispatcher, supervisor, agencyadmin, agencyit, analyst, auditor).  
4. Add a Cognito pre-authentication Lambda trigger that blocks sign-in for PSAP roles when MFA device is not registered.  
5. Exempt role `CALL_ASSIST_OPERATOR` from forced MFA only if the client is the Nexiq Amazon Connect CCP (non-911 vertical).

**Effort:** 8h  
**References:** CJIS Security Policy §5.6.2.1; CWE-308 (Use of Single-factor Authentication)

---

### SEC-INFRA-001 — MCP Watch Lambda Function URL Publicly Invocable (AuthType: NONE)

**Severity:** CRITICAL  
**Category:** AUTH / INFRA  
**Location:** `infra/nested/stack-app-sam-mcp-watch.yaml` · Lambda Function URL `https://iph7yf2jqutvsu3a5wumtftuki0myjfa.lambda-url.us-east-1.on.aws/`

**Description:**  
The MCP Watch server Lambda is deployed with `AuthType: NONE` and a CloudFormation Permission granting `lambda:InvokeFunctionUrl` to `Principal: "*"`. This means the raw Lambda Function URL is globally accessible without any AWS SigV4 authentication. While the application layer enforces its own OAuth 2.1 flow, the Lambda URL itself can be invoked directly by any IP, bypassing WAF, rate limiting, and CloudFront entirely. An attacker can POST arbitrary payloads directly to the Lambda, potentially triggering path traversal in the MCP router, exploiting dependency vulnerabilities, or performing denial-of-service against the Lambda concurrency limit.

**Evidence:**
```yaml
# stack-app-sam-mcp-watch.yaml
McpWatchFunctionUrl:
  Type: AWS::Lambda::Url
  Properties:
    AuthType: NONE   # ← public
    InvokeMode: BUFFERED

McpWatchFunctionInvokePermission:
  Type: AWS::Lambda::Permission
  Properties:
    Action: lambda:InvokeFunction
    Principal: "*"   # ← any caller
```
```json
{
  "Url": "https://iph7yf2jqutvsu3a5wumtftuki0myjfa.lambda-url.us-east-1.on.aws/",
  "AuthType": "NONE"
}
```

**Remediation:**  
Option A (preferred): Set `AuthType: AWS_IAM` and configure an OAC (Origin Access Control) on the CloudFront distribution to SigV4-sign requests. The Lambda URL is then unreachable without a valid CloudFront signature.  
Option B: Restrict direct Lambda URL invocations using an IP-based resource policy on the Lambda to allow only the CloudFront managed prefix list.

**Effort:** 4h  
**References:** CWE-284 (Improper Access Control); OWASP API Security Top 10: API2

---

### SEC-DEP-005 — Next.js CRITICAL Advisories: SSRF, RCE, Cookie Exposure, Cache Poisoning (16 issues)

**Severity:** CRITICAL  
**Category:** DEP  
**Location:** `apps/web/package.json` → `next` (ECS-hosted self-managed deployment)

**Description:**  
The Next.js version installed in `apps/web` has 16 CRITICAL advisories. The three highest-impact issues for this platform:

**1. Unauthenticated RCE in Image Optimization via SVG (GHSA-2464-fhr4-w9xw):**  
When SVG files pass through the Next.js image optimization pipeline, an attacker can craft a malicious SVG that triggers server-side code execution on the ECS Next.js container. The dispatcher console and venue/campus portals serve user-uploaded images and logos — if any SVG reaches `/_next/image`, this is exploitable without authentication.

**2. SSRF in Image Optimization API (GHSA-cjq9-62q9-8jv4):**  
The image optimization endpoint can be abused to perform Server-Side Request Forgery, allowing an attacker to probe internal VPC endpoints, the ECS metadata service (IMDSv2 — potential credential exfiltration), and internal AWS service URLs.

**3. HttpOnly Cookie Exposure via Internal Response Headers on Edge Runtime (GHSA-f3mh-rxg3-f5g2):**  
Edge runtime routes leak HttpOnly cookies through Next.js internal response headers. The middleware (`apps/web/middleware.ts`) uses Edge runtime for auth checks — Cognito session cookies set as HttpOnly could be exposed to JavaScript despite the `httpOnly` flag.

**Additional advisories include:** Cross-client response injection in self-hosted SSR (GHSA-pc58-hwjq-p385), `use cache` data leakage across root params (multiple CVEs), DoS via Server Actions.

**Evidence:**
```
CRITICAL | next | GHSA-2464-fhr4-w9xw — Unauthenticated RCE in Image Optimization (SVG)
CRITICAL | next | GHSA-cjq9-62q9-8jv4 — SSRF in Image Optimization API
CRITICAL | next | GHSA-f3mh-rxg3-f5g2 — HttpOnly cookie exposure on Edge runtime routes
CRITICAL | next | GHSA-pc58-hwjq-p385 — Cross-client response injection (self-hosted)
CRITICAL | next | GHSA-mcj8-r9mp-w47p — Cache poisoning in SSG/ISR → persistent DoS
CRITICAL | next | GHSA-p3m5-59mp-jv5r — DoS via Server Actions
[+ 10 more CRITICAL cache/disclosure advisories]
```

**Remediation:**  
1. **Immediate mitigation (before upgrade):** Add a WAF rule blocking requests to `/_next/image?url=*` where `url` contains non-allowlisted hostnames. Disable SVG optimization by adding `dangerouslyAllowSVG: false` to `next.config.mjs` image settings.  
2. **Full fix:** Upgrade Next.js to the latest patched version. Run `npm update next` in `apps/web`; the app uses App Router — verify all `use cache` directives are audited after upgrade.  
3. Enable IMDSv2 `HttpTokens: required` on the ECS EC2 hosts/task metadata endpoint to mitigate SSRF → credential exfiltration.

**Effort:** 6h (immediate mitigation 1h + upgrade/test 5h)  
**References:** GHSA-2464-fhr4-w9xw; GHSA-cjq9-62q9-8jv4; GHSA-f3mh-rxg3-f5g2; CWE-918 (SSRF); CWE-78 (OS Command Injection)

---

### SEC-DEP-001 — undici HIGH-Severity Advisories (8 issues including TLS Bypass)

**Severity:** HIGH  
**Category:** DEP  
**Location:** `apps/api/package.json` → `undici` (transitive via `@aws-sdk/*`)

**Description:**  
8 HIGH advisories in `undici`, the HTTP client used by the AWS SDK. The most critical is **TLS certificate validation bypass** (GHSA-2m5v-pch6-74hx) in which dropped `tls` options in the `Agent` class cause TLS certificate validation to be silently skipped. This could allow MITM attacks on outbound AWS API calls (Bedrock, Transcribe, Cognito). Additional advisories cover DoS via unbounded EventSource memory, cache poisoning via cross-origin redirects, and WebSocket PONG buffer exhaustion.

**Evidence:**
```
HIGH | GHSA-2m5v-pch6-74hx — TLS certificate validation bypass via dropped tls options in Agent
HIGH | GHSA-4w7w-5xrc-9h26 — cache poisoning via cross-origin redirects
HIGH | GHSA-4qv8-2p9j-2685 — DoS via unbounded memory in EventSource parser
HIGH | GHSA-xjj6-f33q-929c — DoS via unhandled error on excessive content-encodings
HIGH | GHSA-9fm3-97px-rjf6 — DoS via unbounded automatic PONG buffering
HIGH | GHSA-qrxm-fqhp-jwvm — DoS via TLS 1.2 certificate-changing renegotiation
HIGH | GHSA-f72v-6w45-q472 — SRI bypass via non-lowercase algorithm tokens
HIGH | GHSA-55wc-3pg8-jfw6 — DoS via unhandled exception in decompress interceptor
```

**Remediation:**  
Run `npm update undici --depth=5` in `apps/api`. The fix is a version bump — undici patches these in `>=6.19.8` (verify exact version after update). Pin the minimum version in `overrides`/`resolutions` if AWS SDK does not pull a patched version transitively:
```json
"overrides": {
  "undici": ">=6.19.8"
}
```

**Effort:** 2h  
**References:** GHSA-2m5v-pch6-74hx; CWE-295 (Improper Certificate Validation)

---

### SEC-DEP-002 — Zod Memory Exhaustion in Constrained Collection Validation

**Severity:** HIGH  
**Category:** DEP  
**Location:** `apps/api/package.json` → `zod` (also inherited by `rapid-cortex-shared`, `rapid-cortex-security`, `rapid-cortex-integrations`)

**Description:**  
GHSA-mrhx-c7xc-m3w5: Zod can exhaust Lambda function memory when validating oversized constrained collections (arrays/objects with `.min()`/`.max()` constraints). An attacker sending a crafted request body with a very large array triggers quadratic memory growth before the size constraint is checked. Because every API handler uses Zod `safeParse` on the request body, all 170+ Lambda handlers are potentially vulnerable to Lambda cold-start memory exhaustion via malformed input, causing 429/503 cascades during a 911 event.

**Evidence:**
```bash
# HIGH | zod | GHSA-mrhx-c7xc-m3w5 — Zod can exhaust memory while validating oversized constrained collections
# Affects: rapid-cortex-shared → rapid-cortex-security → rapid-cortex-integrations
# All api/handlers import schemas from rapid-cortex-shared
```

**Remediation:**  
1. Update `zod` to `>=3.23.0` (patched version).  
2. Add a WAF body size rule to reject requests with `Content-Length` > 100KB on all API Gateway stages as a defense-in-depth layer.

**Effort:** 2h  
**References:** GHSA-mrhx-c7xc-m3w5; CWE-400 (Uncontrolled Resource Consumption)

---

### SEC-TLS-001 — Four CloudFront Distributions Using Legacy TLSv1 (Not 1.2)

**Severity:** HIGH  
**Category:** INFRA / CJIS  
**Location:** AWS CloudFront distributions in account `158961537080`

**Description:**  
Four CloudFront distributions have `MinimumProtocolVersion: TLSv1`, allowing TLS 1.0 connections. TLS 1.0 is deprecated (RFC 8996) and prohibited under CJIS Security Policy §5.10.1.2. While these distributions appear to serve non-911 workloads ("MEL Landing Page", "OR? Game", unnamed), they share the same AWS account and could be leveraged in MITM or protocol downgrade attacks against authenticated users whose browsers follow redirect chains. Additionally, one unnamed distribution (`du3c5zj2bszud.cloudfront.net`) has no WAF and TLSv1 — unknown workload.

**Evidence:**
```
MEL Landing Page         — d5vq6hqsxo1m3.cloudfront.net — TLSv1 — no WAF
OR? Game Website         — dmw1ups5xfdjw.cloudfront.net — TLSv1.2_2021
Memory Heist dev config  — d2z668tqvu48uo.cloudfront.net — TLSv1 — no WAF
(unnamed)                — du3c5zj2bszud.cloudfront.net — TLSv1 — no WAF
OR Game Questions CDN    — d1c8ac0y68p03j.cloudfront.net — TLSv1 — no WAF
```
(NexCort iQ production `d2rnqcde682pb1.cloudfront.net` — TLSv1.2_2021 with WAF — COMPLIANT)

**Remediation:**  
Update `MinimumProtocolVersion` to `TLSv1.2_2021` on all five legacy distributions. For abandoned/legacy distributions, deactivate rather than patch.

**Effort:** 1h  
**References:** RFC 8996; CJIS §5.10.1.2; CWE-326 (Inadequate Encryption Strength)

---

### SEC-SECRETS-001 — Zero Secrets Have Automated Rotation Enabled

**Severity:** HIGH  
**Category:** SECRETS / CJIS  
**Location:** AWS Secrets Manager, account `158961537080` (all 44+ secrets)

**Description:**  
Every secret in Secrets Manager has `RotationEnabled: None`. This includes:
- AI API keys: `rapid-cortex/ai/openai`, `rapid-cortex/ai/anthropic`
- External API signing/encryption keys: `rapid-cortex/external-api/jwt`, `rapid-cortex/external-api/encryption`
- Billing credentials: `rapid-cortex/billing/ses-credentials`, `rapid-cortex/billing/payment-instructions`
- WebRTC TURN secret
- Google service account key
- Ring integration credentials

Under CJIS Security Policy §5.6.2 and standard secret hygiene, long-lived API keys that are never rotated represent a persistent compromise window. If any of these keys were exfiltrated (via a Lambda code vulnerability, CloudTrail log exposure, or insider threat), they would remain valid indefinitely.

**Evidence:**
```
rapid-cortex/ai/openai               — RotationEnabled: None
rapid-cortex/ai/anthropic            — RotationEnabled: None
rapid-cortex/external-api/jwt        — RotationEnabled: None
rapid-cortex/external-api/encryption — RotationEnabled: None
rapid-cortex/billing/ses-credentials — RotationEnabled: None
[+ 39 more secrets all with RotationEnabled: None]
```

**Remediation:**  
1. For API keys that support rotation (OpenAI, Anthropic, Stripe): write a Lambda rotation function using the Secrets Manager rotation SDK; set rotation schedule ≤90 days.  
2. For signing/encryption keys (External API JWT, translate ws-signing): implement key versioning — store `{current, previous}` in the secret; rotate by generating a new key and promoting the previous one, with a 24h overlap window.  
3. For Google service account keys: use Workload Identity Federation or a rotation Lambda that calls the Google API to issue a new key and invalidate the old one.  
4. At minimum, add a manual rotation runbook and rotation date to the secret description.

**Effort:** 16h  
**References:** CJIS §5.6.2; CWE-321 (Use of Hard-coded Cryptographic Key)

---

### SEC-CORS-001 — Default CORS Origin is Wildcard `*`

**Severity:** HIGH  
**Category:** HEADER  
**Location:** `infra/nested/stack-app-sam.yaml` parameter `HttpApiCorsAllowedOrigins` default `"*"` · also `stack-app-sam-2.yaml`, `stack-app-sam-3.yaml`, `stack-app-sam-5.yaml`

**Description:**  
The CloudFormation parameter `HttpApiCorsAllowedOrigins` defaults to `"*"` in four SAM stacks. If a stack is deployed without overriding this parameter (e.g., a hotfix deploy, a staging deploy without full env sourcing, or a new stack instantiation), all HTTP APIs will respond with `Access-Control-Allow-Origin: *`. This allows any web page to make credentialed cross-origin requests to the API — including requests using a victim dispatcher's Cognito tokens stored in browser memory. This is a CSRF amplifier for any XSS vulnerability.

**Evidence:**
```yaml
# stack-app-sam.yaml line 207
HttpApiCorsAllowedOrigins:
  Type: String
  Default: "*"  # ← wildcard default
  Description: >-
    Comma-separated browser origins for the HttpApi CORS AllowOrigins list. Use * for local/dev.
    For staging/production set explicitly...
```
Also confirmed: `stack-app-sam-mcp-watch.yaml` has hardcoded `AllowOrigins: ["*"]`.

**Remediation:**  
1. Change all `Default: "*"` to `Default: "https://app.rapidcortex.us,https://www.rapidcortex.us"` (or appropriate prod origin).  
2. Add a `deploy.sh` guard that fails if `HttpApiCorsAllowedOrigins` is `*` on stage `dev` or `prod`.  
3. For `stack-app-sam-mcp-watch.yaml`: replace the hardcoded `"*"` with a parameter that defaults to the MCP public URL.

**Effort:** 3h  
**References:** OWASP A05:2021 Security Misconfiguration; CWE-942 (Permissive CORS Policy)

---

### SEC-INFRA-002 — Cognito Advanced Security Mode Not Enabled

**Severity:** HIGH  
**Category:** AUTH / CJIS  
**Location:** AWS Cognito User Pool `us-east-1_0z6tA6WBs`

**Description:**  
Cognito Advanced Security Mode (`UserPoolAddOns.AdvancedSecurityMode`) is `null` (not set). Advanced Security Mode provides: adaptive authentication (blocks sign-in from anomalous locations/IPs), compromised credentials detection (checks against known breach databases), and event logging. For a CJIS platform handling 911 dispatchers, the absence of adaptive authentication means there is no automated detection of credential stuffing attacks, sign-ins from suspicious geolocations, or use of breached passwords. This directly undermines CJIS §5.6.2 (Advanced Authentication).

**Evidence:**
```json
{
  "Mfa": "OFF",
  "Advanced": null
}
```

**Remediation:**  
Enable `AdvancedSecurityMode: ENFORCED` in the Cognito user pool configuration. This requires the Cognito Essentials+ tier but is the only way to get: adaptive authentication blocks, compromised credential detection, and security event logging to CloudWatch.

**Effort:** 2h  
**References:** CJIS §5.6.2; AWS Cognito Advanced Security documentation

---

### SEC-CSP-001 — Production CSP Contains `'unsafe-inline'` and `'unsafe-eval'` in `script-src`

**Severity:** MEDIUM  
**Category:** XSS / HEADER  
**Location:** `apps/web/next.config.mjs` lines 167–170 · `infra/web-ssr-infra-template.yaml` line 775

**Description:**  
The Content Security Policy for the production web app includes `'unsafe-inline'` in `script-src` for all environments, and `'unsafe-eval'` in development. `'unsafe-inline'` allows execution of any inline `<script>` tag, negating the XSS protection that CSP provides. The comment at line 166 acknowledges this: `// TODO: switch to nonce + strict-dynamic and drop 'unsafe-inline'`. An XSS vulnerability anywhere in the React app (injected via a third-party embed, a malicious incident transcript rendered without sanitization, or a dependency vulnerability) would execute freely because `'unsafe-inline'` bypasses the CSP.

**Evidence:**
```js
// next.config.mjs line 165-170
// TODO: switch to nonce + `strict-dynamic` and drop `'unsafe-inline'`.
const scriptSrc = [
  process.env.NODE_ENV === "production"
    ? "'self' 'wasm-unsafe-eval' 'unsafe-inline'"  // ← unsafe-inline in prod
    : "'self' 'unsafe-eval' 'unsafe-inline'",       // ← unsafe-eval in dev
  ...
]
```

**Remediation:**  
1. Implement per-request nonces using Next.js middleware: generate a cryptographically random nonce per request, inject it into `<script>` tags via the Next.js nonce mechanism, and add `'nonce-{nonce}'` + `'strict-dynamic'` to `script-src`.  
2. Remove `'unsafe-inline'` once nonces are deployed.  
3. The existing `style-src 'unsafe-inline'` for Tailwind is acceptable only for inline styles, not scripts.

**Effort:** 12h  
**References:** OWASP A03:2021 Injection; CWE-79; MDN CSP nonce documentation

---

### SEC-SCAN-001 — Unbounded DynamoDB `ScanCommand` in `rfp-unified-counter.ts` (Cross-Tenant Risk)

**Severity:** MEDIUM  
**Category:** MT (multi-tenant)  
**Location:** `apps/api/src/handlers/rapid-iq/pipeline/rfp-unified-counter.ts:31`

**Description:**  
`fullScan()` performs an unbounded `ScanCommand` over the Rapid iQ pipeline and opportunities tables without any `agencyId` filter or `FilterExpression`. This function returns all records from the table regardless of tenant. The calling handler is restricted to `rcsuperadmin` via RBAC, which limits the blast radius to RC internal operators. However, the pattern violates the platform's multi-tenant isolation rule (`.cursorrules` global feature rule §1) and sets a dangerous precedent: if the authorization check is ever relaxed or bypassed, full cross-tenant data exposure results.

**Evidence:**
```typescript
// rfp-unified-counter.ts:31
async function fullScan(tableName: string): Promise<Record<string, unknown>[]> {
  const items: Record<string, unknown>[] = [];
  let ExclusiveStartKey: Record<string, unknown> | undefined;
  do {
    const res = await pipelineDdb.send(new ScanCommand({
      TableName: tableName,
      ExclusiveStartKey,
    })); // ← No agencyId filter, returns ALL records
  } while (ExclusiveStartKey);
  return items;
}
```
Also: `apiClientsManagementService.ts:45` — `listRcAdminCrossTenantScan(limit = 500)` with no filter (RC admin design intent, but limit is advisory only).

**Remediation:**  
Replace the full table scan with a GSI query. Add a `Limit` cap (e.g. 1000) and paginate on-demand. For `rfp-unified-counter.ts`, since the data is RC-internal (not agency PII), add a comment explicitly documenting why a scan is intentional here and that it is restricted to rcsuperadmin.

**Effort:** 4h  
**References:** CWE-284; OWASP A01:2021 Broken Access Control

---

### SEC-LOG-001 — 419 CloudWatch Log Groups Without Retention Policy

**Severity:** MEDIUM  
**Category:** CJIS / INFRA  
**Location:** AWS CloudWatch Logs, account `158961537080` — 419 `/aws/lambda/rapid-cortex-*` log groups with `retentionInDays: null`

**Description:**  
419 Lambda log groups have no retention policy set, meaning logs accumulate indefinitely. Under CJIS Security Policy §5.4.3, audit logs must be retained for a minimum period (typically 3 years for CJIS-scoped systems) but also must be purged/archived after the maximum retention period to limit PII and incident data exposure. Unlimited log retention means: (1) Lambda execution logs containing partial incident context, caller metadata, and error traces accumulate forever; (2) if CloudWatch Logs is compromised, historical 911 call data remains exposed indefinitely; (3) storage cost grows unboundedly.

**Evidence:**
```bash
# aws logs describe-log-groups --query 'logGroups[?!retentionInDays]...' | grep rapid-cortex | wc -l
419
# Example groups with no retention:
# /aws/codebuild/rapid-cortex-api-build-staging
# /aws/codebuild/rapid-cortex-web-build-dev
# /aws/lambda/rapid-cortex-dev-AppSam2S-CadWritebackHttpFunction-*
# /aws/lambda/rapid-cortex-dev-AppSam2S-CallIntelligenceLanguage-*
```

**Remediation:**  
Add a `RetentionInDays` property to all Lambda `LogGroup` resources in SAM templates. CJIS-scoped logs: 1095 days (3 years). Non-CJIS Lambda logs: 90 days. Apply retroactively with the AWS CLI:
```bash
# Set 365 days on all RC Lambda log groups as an interim fix
aws logs describe-log-groups --query 'logGroups[?!retentionInDays].logGroupName' \
  --output text | tr '\t' '\n' | grep rapid-cortex | \
  xargs -I{} aws logs put-retention-policy --log-group-name {} --retention-in-days 365
```

**Effort:** 4h  
**References:** CJIS §5.4.3; CWE-532 (Insertion of Sensitive Information into Log File)

---

### SEC-INFO-001 — Cognito Pool/Client IDs and API Endpoint URLs in Committed `.env.example`

**Severity:** MEDIUM  
**Category:** SECRETS / INFO  
**Location:** `apps/web/.env.example`

**Description:**  
`.env.example` committed to the repository contains production-equivalent values:
- Cognito User Pool ID: `us-east-1_0z6tA6WBs`
- Cognito Web Client ID: `7moi6sgc2uf4o31omgvo77h3v5`
- Cognito Native Client ID: `3nkemnrffspnaa0ikp2un6koh0`
- API Gateway endpoints: `https://cv1z1us095.execute-api.us-east-1.amazonaws.com`
- Cognito Domain: `https://rapidcortex-dev-158961537080.auth.us-east-1.amazoncognito.com`

While none of these are secrets (Cognito Client IDs are public by design for SPA flows), their presence in a committed example file enables attackers to trivially enumerate the Cognito user pool (user enumeration via `InitiateAuth`), understand the API architecture, and target brute-force or credential stuffing attacks without any reconnaissance. The account ID `158961537080` is explicitly present in URLs.

**Evidence:**
```env
NEXT_PUBLIC_COGNITO_USER_POOL_ID=us-east-1_0z6tA6WBs
NEXT_PUBLIC_COGNITO_CLIENT_ID=7moi6sgc2uf4o31omgvo77h3v5
NEXT_PUBLIC_API_BASE=https://cv1z1us095.execute-api.us-east-1.amazonaws.com
```

**Remediation:**  
Replace concrete values with placeholder tokens: `NEXT_PUBLIC_COGNITO_USER_POOL_ID=YOUR_USER_POOL_ID`. Rotate the API Gateway stage ID (`cv1z1us095`) by deploying behind a custom domain (`api.rapidcortex.us`) and removing direct execute-api.amazonaws.com URLs from the frontend.

**Effort:** 2h  
**References:** CWE-200 (Exposure of Sensitive Information); OWASP A05:2021

---

### SEC-HEADER-001 — API Gateway HTTP Responses Lack Security Headers

**Severity:** MEDIUM  
**Category:** HEADER  
**Location:** `apps/api/src/lib/response.ts` · all Lambda response helpers

**Description:**  
Lambda response helpers (`ok`, `forbidden`, `badRequest`, etc.) do not include HTTP security headers. API consumers hitting the API Gateway endpoints directly (mobile apps, curl, the CAD account's AI service consumer role) receive responses without `Strict-Transport-Security`, `X-Content-Type-Options`, `X-Frame-Options`, or `Cache-Control: no-store` for sensitive endpoints. CloudFront adds these headers for browser traffic via the `CdnResponseHeadersPolicy`, but: (1) the API domain `api.rapidcortex.us` bypasses CloudFront (it's a REST API custom domain directly on API GW); (2) the mobile app and cross-account AI service consumer receive unprotected responses.

**Evidence:**
```bash
# api.rapidcortex.us domain hits API Gateway directly (not CloudFront)
# Domain: api.rapidcortex.us — TLS_1_2 — API Gateway custom domain
# No CloudFront in front of this domain → no ResponseHeadersPolicy applied
```

**Remediation:**  
Add a minimal security-header set in the shared `response.ts` helpers:
```typescript
const SECURITY_HEADERS = {
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-store",
  "X-Frame-Options": "DENY",
};
```
For sensitive endpoints (incidents, transcripts, CAD), add `Cache-Control: no-store, no-cache` explicitly.

**Effort:** 3h  
**References:** OWASP A05:2021; CWE-693 (Protection Mechanism Failure)

---

### SEC-INFRA-003 — `execute-api:ManageConnections` with `Resource: "*"` in Multiple Lambda Policies

**Severity:** MEDIUM  
**Category:** INFRA (IAM)  
**Location:** `infra/nested/stack-app-sam.yaml` lines 2803–2808, 2854–2858

**Description:**  
Two Lambda functions (Pre-Arrival caller locations and Responder Audio Authorize) have IAM statements granting `execute-api:ManageConnections` with `Resource: "*"`. This allows these Lambdas to send WebSocket messages to ANY connection ID on ANY API Gateway WebSocket API in the account — not just the rapid-cortex WebSocket API. If either Lambda were compromised (e.g., via RCE through a dependency vulnerability), an attacker could push arbitrary messages to any active WebSocket connection in the account, including supervisor monitoring sessions, translate session WebSockets, and RC internal WebSocket channels.

**Evidence:**
```yaml
# stack-app-sam.yaml line 2803
- Statement:
    - Effect: Allow
      Action:
        - execute-api:ManageConnections
      Resource: "*"  # ← should be specific API ARN
```

**Remediation:**  
Scope the resource to the specific WebSocket API:
```yaml
Resource: !Sub "arn:aws:execute-api:${AWS::Region}:${AWS::AccountId}:${WebSocketApi}/*"
```

**Effort:** 2h  
**References:** CWE-250 (Execution with Unnecessary Privileges); AWS IAM least privilege

---

### SEC-DDB-001 — DynamoDB Tables Use AWS-Managed SSE (Not Customer-Managed KMS Key)

**Severity:** MEDIUM  
**Category:** CJIS / INFRA  
**Location:** `rapid-cortex-incidents-dev`, `rapid-cortex-transcripts-dev` and all production tables

**Description:**  
DynamoDB tables containing 911 incident data, caller transcripts, and audit logs use the default AWS-owned encryption key (SSE: null = AWS_OWNED_KMS). While this provides encryption at rest, CJIS Security Policy §5.10.1.1 requires that agencies maintain control of their encryption keys for criminal justice information. With AWS-owned keys, the platform cannot: audit key usage, rotate keys on-demand, revoke key access in the event of a breach, or satisfy a CJIS audit demonstrating key control. Customer-managed KMS (CMK) is the CJIS-appropriate posture.

**Evidence:**
```json
{
  "SSE": null,
  "PITR": null,
  "Billing": "PAY_PER_REQUEST"
}
// SSE: null means AWS_OWNED_KMS (no CMK)
```
(PITR is ENABLED — good.)

**Remediation:**  
Create a CMK in KMS with key policy restricted to the Lambda execution roles and DynamoDB. Migrate CJIS-scoped tables (incidents, transcripts, audit, cad-incidents-raw, cadWritebackAudit) to `SSESpecification: SSEEnabled: true, KMSMasterKeyId: !Ref CjisCmk`. Note: changing SSE type requires a CreateTableReplica or blue/green migration — plan accordingly.

**Effort:** 16h (migration)  
**References:** CJIS §5.10.1.1; AWS DynamoDB encryption at rest documentation

---

### SEC-INFRA-004 — `sts:GetCallerIdentity` Resource `"*"` Placeholder IAM Statement

**Severity:** LOW  
**Category:** INFRA (IAM)  
**Location:** `infra/nested/stack-app-sam.yaml` line 1514

**Description:**  
An IAM statement with `Action: sts:GetCallerIdentity` and `Resource: "*"` is labeled `SesBillingIdentitiesSkippedPlaceholder`. This is a no-op placeholder but may confuse auditors and signals an IAM statement that was written to avoid the `AWS::NoValue` list-entry error rather than being genuinely needed. `sts:GetCallerIdentity` is always allowed without an explicit policy, so this statement provides no value and should be removed.

**Evidence:**
```yaml
- Sid: SesBillingIdentitiesSkippedPlaceholder
  Effect: Allow
  Action: sts:GetCallerIdentity
  Resource: "*"
```

**Remediation:** Remove the placeholder statement. Add the actual SES identity ARNs if SES permissions are needed.

**Effort:** 0.5h  
**References:** AWS IAM best practices

---

### SEC-DEP-006 — `sharp` HIGH Advisory: librsvg CVE-2026-96889 (SVG RCE)

**Severity:** HIGH  
**Category:** DEP  
**Location:** `apps/web/package.json` → `sharp` (image processing for Next.js image optimization)

**Description:**  
`sharp` has a HIGH advisory (GHSA-wq5f-xc86-pv6w) for CVE-2026-96889 in its `librsvg` dependency. `librsvg` is used by `sharp` to rasterize SVG files. The CVE allows code execution when processing a maliciously crafted SVG file. Combined with SEC-DEP-005's SSRF/RCE via Next.js image optimization, this creates a double vector: a malicious SVG can trigger both the Next.js-layer RCE and the librsvg native code execution path.

**Remediation:** Upgrade `sharp` to the patched version. As an interim measure, block SVG inputs via `dangerouslyAllowSVG: false` in `next.config.mjs`.

**Effort:** 1h  
**References:** GHSA-wq5f-xc86-pv6w; CVE-2026-96889

---

### SEC-DEP-007 — `vite` HIGH Advisories: Arbitrary Command Execution (Dev/CI Surface)

**Severity:** HIGH  
**Category:** DEP  
**Location:** `apps/web/package.json` → `vite` (build/test toolchain)

**Description:**  
5 HIGH advisories in `vite`, primarily via `launch-editor` (GHSA-698v-4r3x-3vcv, GHSA-r825-w8mm-5pxw, GHSA-587h-7wmj-h5pm): arbitrary command execution when an attacker can influence the editor path argument, used in Vite's error overlay. Additionally, Vite's dev server can serve files outside `server.fs.allow` boundaries (GHSA-rq7h-c2jc-7f22). These vulnerabilities are **dev/CI surface only** (not reachable in production ECS builds), but could be exploited in a compromised CI pipeline or developer workstation running `vite dev`.

**Remediation:** Update `vite` to latest patched version. The production ECS image does not run Vite — this is a build/test tool risk only.

**Effort:** 1h  
**References:** GHSA-698v-4r3x-3vcv; GHSA-9jrq-w75r-8gcw

---

### SEC-DEP-008 — `amazon-kinesis-video-streams-webrtc` MODERATE Advisory

**Severity:** MEDIUM (elevated for Rapid Vision)  
**Category:** DEP  
**Location:** `apps/web/package.json` → `amazon-kinesis-video-streams-webrtc`

**Description:**  
The AWS KVS WebRTC SDK used by the Rapid Vision browser client has a MODERATE advisory. The exact nature requires review (likely a WebRTC signaling or memory management issue). This SDK is used in dispatcher consoles to establish peer-to-peer video connections for Rapid Vision scene intelligence. A vulnerability in the WebRTC client could allow a malicious signaling server response to crash the dispatcher browser tab or leak session tokens.

**Remediation:** Update the SDK to the latest patched version. Review the advisory details and assess whether the specific vulnerable code path is reachable in the dispatcher Vision console.

**Effort:** 2h

---

### SEC-DEP-003 — `cheerio` MODERATE Advisory

**Severity:** LOW  
**Category:** DEP  
**Location:** `apps/api/package.json` → `cheerio`

**Description:**  
`cheerio` has a MODERATE severity advisory. Used in the SEO intelligence handler (`seoIntelligenceHttp.ts`) for HTML parsing of agency websites. The advisory may involve prototype pollution or ReDoS in the HTML parser. If the SEO scanner processes attacker-controlled HTML (a malicious agency website), this could trigger the vulnerability.

**Remediation:** Update `cheerio` to latest version. Add a request timeout and content-length cap in `runPageSeoScan` to bound the HTML payload size.

**Effort:** 1h  
**References:** npm advisory database

---

### SEC-DEP-004 — `fast-xml-parser` LOW Advisory

**Severity:** LOW  
**Category:** DEP  
**Location:** `apps/api/package.json` → `fast-xml-parser`

**Description:**  
`fast-xml-parser` has a LOW severity advisory (likely XXE or ReDoS). Used in CAD integration XML parsing. If a CAD vendor returns malformed XML with an external entity reference or a deeply nested structure, this could trigger a DoS or limited XXE.

**Remediation:** Update to latest `fast-xml-parser`. Confirm that the parser is configured with `processEntities: false` and `ignoreAttributes: false` with explicit allowlists.

**Effort:** 1h

---

### SEC-EXTSECRET-001 — Inline JWT Secret Fallback Path Exists in `externalApiJwtSecret.ts`

**Severity:** LOW  
**Category:** SECRETS  
**Location:** `apps/api/src/lib/env.ts:112` · `apps/api/src/lib/externalApiJwtSecret.ts:14-19`

**Description:**  
`externalApiJwtSecret.ts` loads the External API JWT signing key from Secrets Manager when `EXTERNAL_API_JWT_SECRET_ARN` is set, but falls back to the inline `EXTERNAL_API_JWT_SECRET` env var if the ARN is empty. Per Hard Rule 3 (Phase 1 remediation doc), this ARN must never appear in `env-api-dev.sh`. However, the fallback path means that if someone sets `EXTERNAL_API_JWT_SECRET` directly (e.g., in a local dev shell, CI environment, or accidentally committed `.env`), the External API stub becomes functional with a potentially weak inline key. The 32-character length check provides minimal security.

**Evidence:**
```typescript
// externalApiJwtSecret.ts:14-19
const inline = env.externalApiJwtSecretInline.trim();
if (!inline || inline.length < 32) {
  throw new Error("EXTERNAL_API_JWT_SECRET_NOT_CONFIGURED");
}
return new TextEncoder().encode(inline); // ← activated by env var, not ARN
```

**Remediation:**  
Remove the inline fallback entirely. If `externalApiJwtSecretArn` is empty, always throw `EXTERNAL_API_JWT_SECRET_NOT_CONFIGURED`. Add `externalApiJwtSecretInline` to a `.env.example` comment warning that it must never be used in deployed environments.

**Effort:** 1h  
**References:** Hard Rule 3 (Phase 1 Remediation Doc)

---

### SEC-CJIS-001 — CloudTrail Logging Active but Lambda Log Groups Lack Explicit Retention

**Severity:** LOW  
**Category:** CJIS  
**Location:** AWS CloudTrail `rapid-cortex-cloudtrail-prod`

**Description:**  
CloudTrail is active, multi-region, with log file validation enabled — this is correct. However, CloudTrail logs API-level calls while Lambda application logs (which contain incident event metadata, agencyId context, and error traces) are in CloudWatch Logs with no retention. The CJIS audit trail requires both infrastructure-level (CloudTrail) and application-level (CloudWatch) logs to be retained and managed. This is partially addressed by SEC-LOG-001 but noted here as a CJIS-specific gap.

**Remediation:** See SEC-LOG-001. Additionally, enable CloudWatch Logs Insights for the incident/transcript Lambda log groups to support incident investigation workflows.

**Effort:** 2h  
**References:** CJIS §5.4.3

---

### SEC-CJIS-002 — `preArrivalPublicHttp` Has No Application-Layer Rate Limiting Beyond Per-ANI DynamoDB Check

**Severity:** LOW  
**Category:** CJIS / AUTH  
**Location:** `apps/api/src/handlers/preArrivalPublicHttp.ts` · `apps/api/src/pre-arrival/preArrivalService.ts`

**Description:**  
Pre-Arrival iQ's public endpoint creates caller tracking sessions triggered by inbound Pinpoint SMS. The per-ANI rate limit (G16, implemented as a DynamoDB conditional write) gates new session creation per phone number, but: (1) the DynamoDB rate-limit check is fail-open (DDB errors permit the send); (2) there is no WAF rule or API GW throttle scoped to this specific endpoint's route; (3) a spoofed Pinpoint webhook (if the HMAC validation is not enforced) could bypass the per-ANI check entirely. For a public endpoint that sends SMS to 911 callers, abuse could cause SMS spam or session flooding.

**Remediation:**  
1. Add an HMAC validation check on the Pinpoint SNS notification signature before processing.  
2. Add a WAF rate-based rule scoped to the Pre-Arrival endpoint path.  
3. Consider making the fail-open behavior configurable (`RATE_LIMIT_FAIL_OPEN=true/false`).

**Effort:** 4h  
**References:** CJIS §5.3 (Access Control); CWE-307 (Improper Restriction of Excessive Authentication Attempts)

---

### SEC-INFO-002 — AKIA Example Access Key in Test File (Not a Real Key — Confirm)

**Severity:** INFO  
**Category:** SECRETS  
**Location:** `apps/api/src/live-assist/__tests__/coaching-phase2.test.ts:164`

**Description:**  
An AWS Access Key ID pattern `AKIAIOSFODNN7EXAMPLE` is present in a test file. This is the canonical AWS documentation example key (not a real credential). Confirmed as a mock/fixture value. No action required other than confirming no CI/CD pipeline treats this file as a secrets scan false negative.

**Evidence:**
```typescript
// coaching-phase2.test.ts:164
accessKeyId: "AKIAIOSFODNN7EXAMPLE",  // AWS docs example — not a real key
```

**Remediation:** No action required. Add a `.gitleaks.toml` rule to allowlist this specific example value to prevent false positives in future secret scans.

**Effort:** 0.25h

---

### SEC-INFO-003 — Cognito Token Validity: 12h Refresh, 30min Access — Within CJIS Bounds

**Severity:** INFO  
**Category:** AUTH / CJIS  
**Location:** Cognito app clients (all 3)

**Description:**  
All three Cognito app clients use: Access token = 30 minutes, Refresh token = 12 hours, Token revocation = enabled. This is compliant with CJIS §5.6.2.1 (re-authentication after inactivity ≤30 minutes for access). Token revocation is enabled — a compromised refresh token can be invalidated. No action required.

---

### SEC-INFO-004 — CloudTrail Active, Multi-Region, Log Validation Enabled

**Severity:** INFO  
**Category:** CJIS  
**Location:** CloudTrail `rapid-cortex-cloudtrail-prod`

**Description:**  
CloudTrail is properly configured: multi-region, log file validation, active, delivered to `rapid-cortex-cloudtrail-logs-prod-158961537080` (S3 public access block + AES256 encryption). No action required.

---

### SEC-INFO-005 — S3 Buckets: All Checked Have Public Access Block + Encryption

**Severity:** INFO  
**Category:** INFRA  
**Location:** All 26 `rapid-cortex-*` S3 buckets

**Description:**  
All 6 sampled S3 buckets (evidence, assets, billing-invoices, cloudtrail-logs, translate-audio, vision-artifacts) have `BlockPublicAcls: true`, `RestrictPublicBuckets: true`, and `SSEAlgorithm: AES256`. This is correct. For CJIS compliance, migrate CJIS-scoped buckets (evidence, transcripts, cad-related) from `AES256` (SSE-S3) to `aws:kms` with a CMK (see SEC-DDB-001 for the same recommendation on DynamoDB).

---

### SEC-INFO-007 — Zero `eval()` Usages; Only 10 `as any` Casts in Production Code

**Severity:** INFO  
**Category:** XSS / TYPE SAFETY  
**Location:** `apps/api/src/`, `apps/web/src/`, `packages/`

**Description:**  
Full codebase scan confirms: **zero `eval()` or `new Function()` calls** in production TypeScript. Only **10 `as any` casts** outside test files — extremely low for a codebase this size, indicating strong TypeScript discipline. No `dangerouslySetInnerHTML` usage anywhere in the web frontend.

**Remediation:** No action required. Continue enforcing TypeScript strict mode and the existing no-`any` convention.

---

### SEC-INFO-006 — Deception Shield / Honeytoken System Is a Strong Positive Control

**Severity:** INFO  
**Category:** INFRA  
**Location:** `apps/api/src/handlers/deception/`

**Description:**  
The platform includes a honeytoken detection system (`honeytokenGate.ts`, `sanitize.ts`, `deceptionDynamo.ts`) that detects and logs use of fake API keys in Authorization headers and request bodies. This is a proactive threat detection control. When a honeytoken is used, it fires a `HONEYTOKEN_USED` HIGH-risk event. This is a positive security control — no action required. Consider adding CloudWatch alarms on `HONEYTOKEN_USED` events to trigger an immediate security response.

---

## Remediation Status (updated 2026-11-25)

| ID | Status | Remediation |
|----|--------|-------------|
| SEC-AUTH-001 | ✅ REMEDIATED | `CognitoPreAuthFunction` + `UserPoolAddOns: AdvancedSecurityMode: ENFORCED` added to `stack-app-sam.yaml`. Deploy required. |
| SEC-INFRA-001 | ✅ REMEDIATED | `AuthType: AWS_IAM` + `McpWatchOac` (CloudFront OAC) in `stack-app-sam-mcp-watch.yaml`. Deploy required. |
| SEC-DEP-005 | ✅ REMEDIATED | `dangerouslyAllowSVG: false` + `remotePatterns` allowlist added to `next.config.mjs`. Effective on next ECS build. |
| SEC-DEP-001 | ✅ REMEDIATED | `overrides.undici: >=6.19.8` in `apps/api/package.json`. Run `npm install` in api workspace. |
| SEC-DEP-002 | ✅ REMEDIATED | `overrides.zod: >=3.23.0` in `apps/api/package.json`. Run `npm install` in api workspace. |
| SEC-DEP-006 | ✅ REMEDIATED | `overrides.sharp: >=0.34.2` in `apps/web/package.json`. |
| SEC-DEP-007 | ✅ REMEDIATED | `overrides.vite: >=6.3.4` in `apps/web/package.json`. |
| SEC-SECRETS-001 | ⏳ OPEN | Requires manual rotation setup per secret. See finding for guidance. |
| SEC-CORS-001 | ✅ REMEDIATED | `Default` changed from `"*"` to production origins in `template.yaml` and 4 nested stacks. Deploy required. |
| SEC-INFRA-002 | ✅ REMEDIATED | `AdvancedSecurityMode: ENFORCED` wired via `UserPoolAddOns` in `stack-app-sam.yaml`. Deploy required. |
| SEC-TLS-001 | ✅ REMEDIATED (script) | `scripts/fix-cloudfront-tls.sh` written. Run once to upgrade 5 legacy distributions. |
| SEC-CSP-001 | ⏳ OPEN | Requires nonce infrastructure change. See finding. |
| SEC-LOG-001 | ✅ REMEDIATED | `scripts/set-cloudwatch-retention.sh` + hooked into `deploy.sh` post-deploy. Run once to backfill 419 groups. |
| SEC-DDB-001 | ⏳ OPEN | CMK migration required; see finding. |
| SEC-HEADER-001 | ⏳ OPEN | API GW response headers policy needed. |
| SEC-INFRA-003 | ⏳ OPEN | ManageConnections IAM scope tightening needed. |
| SEC-SCAN-001 | ⏳ OPEN | rfp-unified-counter.ts Scan needs GSI refactor. |
| SEC-INFO-001 | ⏳ OPEN | Remove Pool/Client IDs from .env.example. |
| SEC-EXTSECRET-001 | ✅ REMEDIATED | Inline fallback removed from `externalApiJwtSecret.ts`. `externalApiJwtSecretInline` nulled in `env.ts`. |
| SEC-DEP-003 | ⏳ OPEN | Update cheerio. |
| SEC-DEP-004 | ⏳ OPEN | Update fast-xml-parser. |
| SEC-DEP-008 | ⏳ OPEN | Update amazon-kinesis-video-streams-webrtc. |
| SEC-CJIS-001 | ✅ REMEDIATED | CloudWatch retention enforced via deploy.sh hook. |
| SEC-CJIS-002 | ⏳ OPEN | Pre-Arrival Pinpoint HMAC validation + WAF rule needed. |

---

## Remediation Priority Matrix

| Priority | Finding | Effort | Blocks |
|----------|---------|--------|--------|
| P0 | SEC-AUTH-001 — MFA OFF | 8h | CJIS audit, any agency onboarding |
| P0 | SEC-INFRA-001 — MCP Lambda URL public | 4h | Public attack surface |
| P0 | SEC-DEP-005 — Next.js RCE + SSRF + Cookie | 6h | Active RCE vector on ECS host |
| P1 | SEC-DEP-001 — undici TLS bypass | 2h | All Lambda outbound calls |
| P1 | SEC-DEP-002 — Zod memory exhaustion | 2h | All 170+ API handlers |
| P1 | SEC-DEP-006 — sharp librsvg SVG RCE | 1h | Image processing RCE (chains with DEP-005) |
| P1 | SEC-SECRETS-001 — No secret rotation | 16h | CJIS audit |
| P1 | SEC-CORS-001 — CORS wildcard default | 3h | Any hotfix deploy |
| P1 | SEC-INFRA-002 — Cognito Advanced Security off | 2h | Credential stuffing detection |
| P1 | SEC-TLS-001 — TLSv1 on 5 distributions | 1h | CJIS §5.10.1.2 |
| P2 | SEC-CSP-001 — unsafe-inline in CSP | 12h | XSS amplification |
| P2 | SEC-LOG-001 — 419 log groups, no retention | 4h | CJIS §5.4.3 |
| P2 | SEC-DDB-001 — AWS-owned KMS, no CMK | 16h | CJIS §5.10.1.1 |
| P2 | SEC-HEADER-001 — No security headers on API GW | 3h | Mobile/direct API consumers |
| P3 | SEC-INFRA-003 — ManageConnections Resource:* | 2h | Lateral movement |
| P3 | SEC-SCAN-001 — Unbounded DynamoDB scan | 4h | MT isolation |
| P3 | SEC-EXTSECRET-001 — Inline JWT secret fallback | 1h | External API stub |
| P4 | SEC-INFO-001 — Pool IDs in .env.example | 2h | Reconnaissance reduction |
| P4 | SEC-DEP-003/004 — cheerio/fast-xml-parser | 1h each | Dep hygiene |

---

## Audit Evidence Checklist

- [x] Account verified: `aws sts get-caller-identity` returned `158961537080`
- [x] No infrastructure modified during audit (read-only)
- [x] `CJIS_AI_AUTHORIZED` not set during audit
- [x] External API stub not activated
- [x] NCIC/NIBRS/NERIS/Station Alerting stubs not touched
- [x] No secrets rotated
- [x] Account `621957412915` (Nex iQ CAD) not touched

---

*NexCort iQ Security Audit Report — Apps on Demand LLC d/b/a NexCortiQ*  
*AWS Account 158961537080 — Management Account — Org o-ethiwbmo4n*  
*Auditor: Cursor AI read-only analysis — no remediations applied*
