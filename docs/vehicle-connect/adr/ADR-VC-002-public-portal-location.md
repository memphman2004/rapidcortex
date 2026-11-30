# ADR-VC-002 — Public portal as a separate Next.js app in the monorepo

**Status:** Accepted (founder, 2026-11-29)
**Related:** ADR-VC-001, ADR-VC-004

## Context
Civilians must not receive agency bundles, share cookies with agency subdomains, or traverse the large role-aware `apps/web/middleware.ts`. Separate repository was considered and rejected: it forfeits shared packages (`rapid-cortex-shared` schemas, design tokens, brand marks).

## Decision
Create **`apps/vehicle-connect`** (npm workspace `apps/*`), a standalone Next.js app.

| Item | Decision |
|---|---|
| Production host | `connect.nexcortiq.us` |
| Non-production host | `connect-dev.nexcortiq.us` as approved — **see conflict C1 in ADR-VC-007**: in this repo `DeploymentStage=dev` is the LIVE production stage. Recommended: `connect-staging.nexcortiq.us` for stage `staging`. No hostname is created until this is settled |
| Framework | Version in the monorepo today is Next.js **16.3.6 / React 19.2.4**. `AGENTS.md` requires reading `node_modules/next/dist/docs/` before writing code (`.cursorrules` still says "Next.js 14") |
| Rendering | Server components by default; BFF route handlers for auth; PWA manifest + service worker (app shell only; never cache request pages or media) |
| Shared code | Only from `packages/shared` (types, Zod schemas, tokens) and approved UI primitives. **No import from `apps/web`**; lint rule (`no-restricted-imports`) enforces it, plus a CI check that the build output has no `/api/admin`, CAD, dispatcher or responder route references |
| Auth config | Own Cognito app client (ADR-VC-001); own env namespace `VEHICLE_CONNECT_*` / `NEXT_PUBLIC_VEHICLE_CONNECT_*` |
| Cookies / sessions | Host-only `__Host-vc_session` (no `Domain` attribute, `Path=/`, `Secure`, `HttpOnly`, `SameSite=Strict`). **No cookie shared across `*.nexcortiq.us` or with `app.rapidcortex.us`** |
| CSP | Strict per-app CSP (nonce-based scripts, `frame-ancestors 'none'`, `connect-src` limited to the portal API origin and KVS endpoints when live video is enabled), HSTS, COOP/COEP as compatible, `Referrer-Policy: no-referrer` on `/r/*` |
| Edge | **Separate CloudFront distribution + separate WAF web ACL**, own ACM certificate |
| Hosting | Follow `infra/web-ecs-fargate.yaml` / `web-ssr-infra-template.yaml` patterns with a **separate ECS service, task definition, target group and image repository**; independent deploy script `scripts/deploy-vehicle-connect.sh {stage}` and independent rollback (previous task definition / CloudFront disable) |
| DNS / certificates | **No DNS records, ACM validation records or production infrastructure are created until explicitly approved.** DNS zone ownership for `nexcortiq.us` is not yet verified |
| API access | Portal talks only to the Vehicle Connect participant API (ADR-VC-001 authorizer). It never calls CAD, dispatcher, responder, supervisor or agency-admin routes and holds no agency credentials |

## Consequences
- One more deployable (cost in Phase 0 §17) but independent blast radius and kill switch.
- Update the monorepo structure list in `.cursorrules` and docs when implementation begins.

## Policy exceptions
`.cursorrules` "Monorepo structure" does not list `apps/vehicle-connect` (documentation update only).
