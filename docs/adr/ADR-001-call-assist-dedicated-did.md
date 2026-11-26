# ADR-001 — Call Assist Dedicated SMS DID

**Status:** PENDING  
**Date:** 2026-11-24  
**Author:** NexCort iQ Engineering

---

## Context

Call Assist (Nexiq) sends outbound SMS confirmations using the same Pinpoint
origination number as Pre-Arrival iQ (`+13198358230`). These are operationally
distinct products with different SMS content, opt-out semantics, and 10DLC campaign
registrations. Sharing the number complicates billing, opt-out tracking, and
campaign compliance.

The `CallAssistSmsOriginationNumber` parameter in `stack-lex.yaml` currently
defaults to `+13198358230` to preserve the live integration until a dedicated DID
is provisioned.

## Decision

Call Assist will get its own dedicated 10DLC-registered origination number before
general availability. The number will be:

1. Provisioned in Pinpoint under the `nexcortiq-prod` account.
2. Associated with a separate 10DLC campaign: use case **Mixed** or **Customer Care**.
3. Passed as `CallAssistSmsOriginationNumber` to `stack-lex.yaml` at deploy time.

Pre-Arrival iQ retains `+13198358230` unchanged.

## Activation Checklist

- [ ] Register a new 10DLC campaign for Call Assist in AWS End User Messaging.
- [ ] Provision a long-code or toll-free number under the new campaign.
- [ ] Update `CallAssistSmsOriginationNumber` in `scripts/env-api-dev.sh` and
      `scripts/env-api-staging.sh` to the new number.
- [ ] Smoke-test Call Assist SMS end-to-end on the new number (staging, then prod).
- [ ] Remove the shared number default from `stack-lex.yaml` once migration is complete.

## Consequences

- Pre-Arrival iQ and Call Assist opt-out lists are independent (correct behavior).
- Each product's 10DLC campaign message volume is tracked separately.
- No impact on existing Call Assist deployments until `CallAssistSmsOriginationNumber`
  is explicitly overridden.
