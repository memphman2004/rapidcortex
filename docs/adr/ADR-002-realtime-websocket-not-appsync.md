# ADR-002 — Real-time push: API Gateway WebSocket (not AppSync)

**Status:** ACCEPTED  
**Date:** 2026-11-24  
**Author:** NexCort iQ Engineering

---

## Context

The original NexCort iQ real-time spec referenced a 6-subscription model that
could be interpreted as AppSync GraphQL subscriptions. During implementation the
team evaluated both AppSync and API Gateway WebSocket API and selected API Gateway
WebSocket.  This decision is recorded here to prevent future confusion and
re-evaluation.

## Options Considered

| Option | Pros | Cons |
|--------|------|------|
| **AWS AppSync** | Built-in subscription management, offline sync, real-time resolver | Per-message pricing at scale; requires GraphQL schema; no native JWT authorizer scoped to our Cognito custom claims (`custom:role`, `custom:agencyId`); DynamoDB resolver cannot enforce agencyId row isolation without a Lambda resolver anyway |
| **API Gateway WebSocket API** | Per-connection pricing; native JWT authorizer using our existing Cognito pool; connection table scoped to `agencyId`; we control broadcast logic via Lambda; no GraphQL schema needed | We manage connection lifecycle manually; `$disconnect` reliability requires TTL-based cleanup |

## Decision

**Use API Gateway WebSocket API** for all real-time push to dispatcher dashboards,
supervisor monitors, and Vision transcript feeds.

The 6 subscription paths from the real-time spec map to WebSocket route keys:

| Subscription | WebSocket route/event |
|---|---|
| Incident created/updated | `incident.updated` pushed on WS connection |
| CAD status update | `cad.unit_status` pushed on WS connection |
| Transcription segment | `rapid-vision.transcript.segment` (Vision events) |
| Geofence alert | `location.geofence_alert` pushed on WS connection |
| Pre-Arrival session update | `pre-arrival.session_updated` pushed on WS connection |
| Supervisor watch notification | `supervisor.watching` pushed on WS connection |

All pushes use the WebSocket Management API (`@connections/{connectionId}`).
Connections are stored in DynamoDB, keyed by `agencyId` for tenant isolation.

### Rapid Vision specifics

Vision events use the `data` envelope shape (see `rapid-cortex-global-features.mdc`):

```json
{ "type": "rapid-vision.transcript.segment", "data": { "segment": {…}, "incidentId": "…", "sessionId": "…" } }
```

A flat `{ type, segment }` push is silently dropped by `asVisionEvent`.

### GSI fallback

The WebSocket connections table has two GSIs: `ByAgencyIncident` and `GSI2`.
Any Lambda querying open connections must try `ByAgencyIncident` first and fall
back to `GSI2` on empty result or exception (GSI may not exist in all environments).

## Consequences

- **No AppSync in this codebase.** Do not create `schema.graphql` or AppSync resolvers.
- WebSocket connection lifecycle (connect/disconnect/TTL) is managed by existing Lambda functions in the primary SAM stack.
- Real-time broadcast latency is < 100 ms from event to dispatcher browser under normal load.
- Scale limit: API Gateway WebSocket handles 500,000 concurrent connections per region (us-east-1); sufficient for current and near-term PSAP footprint.
- Cost at 100,000 concurrent connections: ~$3.50/hour in WebSocket connection minutes vs ~$17.50/hour AppSync subscription minutes (5× cheaper).
