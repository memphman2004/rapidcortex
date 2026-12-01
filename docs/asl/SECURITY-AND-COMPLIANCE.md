# ASL Security, Privacy & Compliance Governance

## 1. Security Controls Implemented

- **Tenant Isolation (`agencyId` Scoping):** Every DynamoDB record (`sessions`, `segments`, `policies`, `providers`, `usage`, `announcements`, `webhooks`) uses `pk = AGENCY#${agencyId}` on every read/write. `resolveScopedAgencyId` denies cross-tenant queries with HTTP `403` for all roles except `rcsuperadmin`.
- **RBAC & Permission Matrix (`packages/security`):** 8 granular permissions (`asl.session.create`, `asl.session.view`, `asl.session.manage`, `asl.interpreter.request`, `asl.escalate`, `asl.usage.view`, `asl.policy.manage`, `asl.announcements.approve`). Wrong roles consistently receive `403`.
- **Zero Client Secrets:** Persistent vendor keys live solely in AWS Secrets Manager (`SIGN_SPEAK_V1_SECRET_ARN`, `SIGN_SPEAK_LEGACY_SECRET_ARN`, `SORENSON_VRI_SECRET_ARN`, `SORENSON_WEBHOOK_SECRET_ARN`, `ASL_PUBLIC_TOKEN_SECRET_ARN`). Admin UI accepts Secrets Manager ARN references only and never renders secret values.
- **Public Token Scoping & Revocation:** Public caller URLs (`/asl/caller/:token`) use HS256 JWTs bound strictly to `(agencyId, sessionId, jti, scope: "asl_caller")` with TTL clamping (`60s..10800s`) and immediate SHA-256 revocation upon `DELETE /sessions/:sessionId`.
- **Encryption & Ephemeral Media:** `AslMediaBucket` enforces AES-256 server-side encryption, `BlockPublicAcls`/`BlockPublicPolicy`/`IgnorePublicAcls`/`RestrictPublicBuckets: true`, and automatic 24-hour object expiration (`asl-ephemeral/`), accessed exclusively over HTTPS/TLS via IAM-scoped Lambdas. DynamoDB `AslTable` enables PITR, SSE, and TTL.
- **Audit Redaction & Trails:** 18 `ASL_*` audit event types via `AuditRepository`; `redactAslLogValue()` strips `authorization`, `x-api-key`, `videoBase64`, `audioBase64`, `secret`, and `token` before structured JSON logging.

---

## 2. Fail-Closed Legal & Safety Defaults

1. **Non-Emergency Automation Disabled by Default:** `automatedAslEnabled: false` and `automatedApprovalStatus: "NOT_APPROVED"` until documented legal, security, effective-communication, and accessibility approval is recorded.
2. **Emergency Safeguards:** `automatedEmergencyAslEnabled: false`, `emergencyAvatarEnabled: false`, and `allowSpeechPlaybackInjectionIntoCallAudio: false` block automated AI translation/avatars and speech audio injection on emergency interactions.
3. **Human Escalation Non-Regression:** Active human VRI sessions never downgrade to AI (`NO_DOWNGRADE_TO_AI`).
4. **Minor Consent (`K-12` / Minor Participants):** Requires explicit guardian consent (`minor_with_guardian`) before processing ASL video.
5. **No Model Training:** `modelTrainingDataSharingEnabled: false` default; caller media must never train external models without separate documented lawful authorization.

---

## 3. Compliance Boundary Notice

- Technical controls in NexCort iQ do **not** independently confer ADA Title II/III, HIPAA, FERPA, CJIS, SOC 2, or ISO 27001 certification for external vendor processing.
- Production transmission of real caller video, CJI, or regulated PII to Sign-Speak or Sorenson remains **BLOCKED BY LEGAL OR SECURITY APPROVAL** until vendor BAAs/DPAs, CJIS/security addenda, and Deaf-user accuracy testing are completed.
