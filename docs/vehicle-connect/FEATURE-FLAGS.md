# Vehicle Connect Feature Flags

Policy exception `ADR-VC-004`: **every Vehicle Connect and Tesla flag defaults to OFF** when unset, empty or malformed. This differs from the platform default (operational flags ON when unset). Only the strings `true` and `1` (trimmed, case-insensitive) turn a flag on.

Source: `packages/shared/src/vehicle-connect/platform/flags.ts` (`VC_FLAG_NAMES`, 22 flags). Templates: `.env.example`, `apps/vehicle-connect/.env.example`, `scripts/env-api-staging.example.sh`, all with every flag set to `false`. `scripts/env-api-dev.sh` is live production and must never carry these flags (a test enforces this).

## Principles

1. **Server-enforced.** The BFF may use `tesla_account_linking_surface` (flags only) to show or hide UI. The API enforces the authoritative `tesla_account_linking` gate on every start, callback and refresh. Client state never grants access.
2. **Fail closed.** Unknown feature, missing registry, missing approval, unknown stage: deny.
3. **A flag is never authorization.** Gates also require the capability registry state, a valid dual-control `ManufacturerApprovalRecord`, agency entitlement, participant consent and (production-class stages) a human `VC-PROD-APPROVAL-YYYY-MM-DD-XXXXXX` reference. No flag overrides manufacturer approval or consent.
4. **Auditable.** Administrative changes are recorded with `recordFeatureFlagChange` (`vehicle_connect.feature_flag.changed`): flag names and before/after booleans only, a required reason, platform approver roles only.
5. **Separate concerns.** Technical verification, manufacturer authorization and operational activation are three independent requirements.

Gate evaluation order: kill switches (global, manufacturer, agency) -> parent flag -> feature flags -> simulation/stage rules -> production approval -> agency entitlement -> capability registry -> dual-control approval (with technical verification where required) -> step-up workflow approval.

## Flag inventory

| Flag | Default | Notes |
|---|---|---|
| `VEHICLE_CONNECT_ENABLED` | off | Parent switch |
| `VEHICLE_CONNECT_PUBLIC_PORTAL_ENABLED` | off | Participant portal |
| `VEHICLE_CONNECT_SIMULATION_ENABLED` | off | Simulation/mock data; forbidden in production-class stages |
| `VEHICLE_CONNECT_REGISTRATION_ENABLED` | off | Participant registration |
| `VEHICLE_CONNECT_SMS_ENABLED` | off | Real messaging stays disabled (ADR-VC-006/008) |
| `VEHICLE_CONNECT_EMAIL_ENABLED` | off | |
| `VEHICLE_CONNECT_PWA_ENABLED` | off | |
| `VEHICLE_CONNECT_MANUAL_UPLOAD_ENABLED` | off | Independent of any manufacturer approval |
| `VEHICLE_CONNECT_RECORDED_VIDEO_ENABLED` | off | Recorded footage handling; never labeled live |
| `VEHICLE_CONNECT_LIVE_VIDEO_ENABLED` | off | Live video, any manufacturer |
| `VEHICLE_CONNECT_RESPONDER_SHARING_ENABLED` | off | |
| `VEHICLE_CONNECT_MANUFACTURER_LOCATION_ENABLED` | off | |
| `VEHICLE_CONNECT_NATIVE_NOTIFICATIONS_ENABLED` | off | |
| `VEHICLE_CONNECT_TESLA_ENABLED` | off | Parent for every Tesla feature |
| `TESLA_EMERGENCY_USE_APPROVED` | off | Records that written Tesla emergency-use authorization exists. Does **not** replace the approval record |
| `TESLA_TELEMETRY_ENABLED` | off | Preparation only; `configure_fleet_telemetry` is unmapped |
| `TESLA_LIVE_VIDEO_ENABLED` | off | |
| `TESLA_RECORDED_VIDEO_API_ENABLED` | off | Direct Tesla recording retrieval stays unmapped |
| `TESLA_LIVE_CAMERA_TECHNICALLY_VERIFIED` | off | **Approved 2026-11-30.** Set `true` only after Tesla confirms an officially supported camera interface and it is independently verified. Separate from `TESLA_LIVE_VIDEO_ENABLED` and from manufacturer approval |
| `VEHICLE_CONNECT_TESLA_PUBLIC_KEY_ENABLED` | off | **Pending founder approval.** Public-key hosting and partner registration |
| `VEHICLE_CONNECT_TESLA_OAUTH_LINKING_ENABLED` | off | **Pending founder approval.** OAuth account linking |
| `TESLA_LIVE_HTTP_ENABLED` | off | **Pending founder approval.** Any outbound Tesla request. Off = zero external calls |

Superseded, never read: `TESLA_INTEGRATION_ENABLED`, `TESLA_NATIVE_NOTIFICATIONS_ENABLED`.

## Features and the flags they need

| Feature | Flags (plus `VEHICLE_CONNECT_ENABLED`) | Also requires |
|---|---|---|
| `tesla_partner_registration` | `VEHICLE_CONNECT_TESLA_ENABLED`, `VEHICLE_CONNECT_TESLA_PUBLIC_KEY_ENABLED` (+ `TESLA_LIVE_HTTP_ENABLED` in the service) | production approval in production-class stages |
| `tesla_account_linking_surface` (BFF only, not an authorization) | portal, registration, Tesla, OAuth-linking flags | n/a |
| `tesla_account_linking` | same as above | registry `accountLinking = available`, production approval |
| `tesla_vehicle_discovery` | linking flags | registry `vehicleDiscovery = available` |
| `tesla_location` | Tesla, manufacturer-location, `TESLA_EMERGENCY_USE_APPROVED` | registry, active dual-control approval naming `gpsLocation`, agency entitlement, consent |
| `tesla_telemetry` | Tesla, manufacturer-location, emergency, `TESLA_TELEMETRY_ENABLED` | registry, approval; operation unmapped |
| `tesla_recorded_video` | Tesla, recorded-video, emergency, `TESLA_RECORDED_VIDEO_API_ENABLED` | registry, approval; operation unmapped |
| `tesla_live_video` | Tesla, live-video, emergency, `TESLA_LIVE_VIDEO_ENABLED`, `TESLA_LIVE_CAMERA_TECHNICALLY_VERIFIED` | registry, approval with technical verification, agency, twelve camera layers |
| `tesla_vehicle_cmds_scope` | same as live video | step-up workflow approval (a code constant, `false`) |

## Adding or changing a flag

1. Add the name to `VC_FLAG_NAMES` (shared) with a gate rule. Do not duplicate an existing capability.
2. Add it as `false` to every env template and update `flags.test.ts` (name count and default-off).
3. Document it here and in the ADR flag table. Flags beyond the approved list need founder approval.
4. Never edit `scripts/env-api-dev.sh`.
