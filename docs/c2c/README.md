# NexCort iQ C2C Hub

NENA EIDO CAD-to-CAD hub for NexCort iQ. This is **not** a CAD of record and **not** an ESInet / 5-nines C2C product.

Live partner CAD writes stay **fail-closed** (`CAD_WRITEBACK_ENABLED=false`) until the CAD write-back addendum and vendor UAT.

## What is live

Eight CAD slots (`CAD_A`–`CAD_H`) per NexCort iQ agency:

| Slot | Default vendor |
|---|---|
| CAD_A / CAD_B | Southern Software |
| CAD_C / CAD_D | CentralSquare |
| CAD_E | Motorola |
| CAD_F | Tyler |
| CAD_G | Hexagon |
| CAD_H | Spillman |

Each slot has independent **on**, **inbound**, and **outbound** toggles (`GET/PATCH /api/c2c/slots`). Inbound defaults on; outbound defaults off.

## What you add later (outside NexCort iQ)

1. **Secrets Manager JSON** at `rapid-cortex/c2c/{agencyId}/cad-a` … `cad-h`:

```json
{
  "baseUrl": "https://vendor-cad.example/api/",
  "apiKey": "",
  "clientId": "",
  "clientSecret": "",
  "authTokenUrl": "",
  "webhookSecret": "hmac-shared-secret",
  "agencyCode": "AGENCY"
}
```

Use `apiKey` **or** OAuth (`clientId` + `clientSecret` + `authTokenUrl`). Until `baseUrl` is an `https` URL, the slot health is `UNKNOWN` and no vendor HTTP runs.

2. **Vendor webhook** `POST` to:

`https://app.rapidcortex.us/api/public/c2c/{agencyId}/cad-a/events`

(and `cad-b` … `cad-h`). Sign the raw body with HMAC-SHA256 in `x-cad-signature` (or the vendor-specific `x-*-signature` header).

Admin UI: `/{jurisdiction}/admin/cad/c2c`.

## Onboarding a customer (runbook)

1. **Deploy / verify the stack.** `bash scripts/deploy-c2c-api-dev.sh` (attaches
   `/api/c2c/*` + `/api/public/c2c/*` routes to the stack-2 HttpApi; forces
   `CAD_WRITEBACK_ENABLED=false`). Verify:
   `aws apigatewayv2 get-routes --api-id t4bdwpjfs5 | grep c2c` returns 10 routes.
2. **Pick the customer's slot** (CAD_A–H) to match their vendor; relabel in the
   admin UI if needed.
3. **Create the slot secret** at `rapid-cortex/c2c/{agencyId}/{slot}` (JSON shape
   above). Inbound-only pilots only need `webhookSecret` (+ optional
   `agencyCode`); add `baseUrl` + auth when the vendor API is ready.
4. **Enable the slot** in the admin UI (`on` + `inbound`; keep `outbound` off).
5. **Hand the vendor** their webhook URL from the admin UI and the HMAC secret
   (`x-cad-signature: sha256=<hex>` of the raw body), plus the vendor spec doc
   for their CAD (`SOUTHERN_SOFTWARE_API_SPEC.md` / `CENTRALSQUARE_API_SPEC.md`).
6. **Smoke test**: signed vendor test incident → `status: OK` with routing
   result → incident visible in `GET /api/c2c/incidents` → audit event written.
7. **Vendor UAT**, then go-live: monitor the first shift, watch
   `GET /api/c2c/health` and the DLQ alarm.
8. **Outbound / write-back** stays off until the agency signs the CAD write-back
   addendum and UAT passes; only then flip `CAD_WRITEBACK_ENABLED` (never in
   prod before go/no-go per repo policy).

## Paths

| Path | Purpose |
|---|---|
| `apps/api/src/c2c/` | EIDO, adapters, transfer rules, hub router |
| `apps/api/src/handlers/c2c/http.ts` | JWT `/api/c2c/*` (slots, health, incidents) |
| `apps/api/src/handlers/c2c/webhook.ts` | Public HMAC webhooks |
| `infra/nested/stack-app-sam-c2c.yaml` | Nested SAM (tables, KMS, SQS, Lambdas, 8 webhook routes) |
| `docs/c2c/SOUTHERN_SOFTWARE_API_SPEC.md` | Vendor ask for Berkeley / Dorchester |
| `docs/c2c/CENTRALSQUARE_API_SPEC.md` | Vendor ask for Charleston County |
