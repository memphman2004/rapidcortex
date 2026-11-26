import { createHash, randomBytes } from "node:crypto";
import type {
  CreatePinpointLinkBody,
  PinpointLinkDispatcherBrief,
  PinpointLinkDispatcherDetail,
  PinpointLinkPublicView,
  PinpointLocationCaptureBody,
  UserContext,
} from "rapid-cortex-shared";
import {
  PINPOINT_CONFIG,
  createPinpointLinkBodySchema,
  pinpointLocationCaptureBodySchema,
  pinpointPublicRevokeBodySchema,
  resolvePinpointIqLocationStatus,
} from "rapid-cortex-shared";
import { AUDIT_EVENT_TYPES, TenantAccessGuard } from "rapid-cortex-security";
import { env } from "../lib/env.js";
import { makeId } from "../lib/ids.js";
import { classifyLocationConfidence } from "../lib/location-confidence.js";
import { buildSmsFactoryEnvForAgency } from "../lib/smsFactoryEnv.js";
import { AuditRepository } from "../repositories/auditRepository.js";
import { PinpointLinkRepository, type PinpointLinkDdbItem } from "../repositories/pinpointLinkRepository.js";
import { IncidentRepository } from "../repositories/incidentRepository.js";
import { resolveIncidentRead } from "../lib/incidentReadAccess.js";
import { sendIncidentMediaLinkSms } from "./sms/smsProviderFactory.js";

const linkRepo = new PinpointLinkRepository();
const auditRepo = new AuditRepository();
const incidentRepo = new IncidentRepository();

/** Incident states after which a caller's live location must stop being accepted. */
const CLOSED_INCIDENT_STATUSES: ReadonlySet<string> = new Set(["completed", "archived"]);

/**
 * Live location stops the moment the incident closes. Incident closure has several writers (dispatcher,
 * CAD ingest, demo runner), so this is enforced at the point of use: every accepted GPS update checks
 * the incident, and a closed incident revokes the caller's link and rejects the update.
 *
 * An incident that cannot be found (e.g. a QR intake session created before its incident record) is
 * not treated as closed — link expiry and caller revoke still bound those sessions.
 */
async function revokeLinkIfIncidentClosed(row: PinpointLinkDdbItem): Promise<void> {
  const incident = await incidentRepo.get(row.incidentId);
  if (!incident || incident.agencyId !== row.agencyId) return;
  if (!CLOSED_INCIDENT_STATUSES.has(incident.status)) return;

  const now = new Date().toISOString();
  const outcome = await linkRepo.revokeIfActive(row.linkId, {
    revokedAt: now,
    updatedAt: now,
    revokedReason: "incident_closed",
    revokedBy: "system:incident-closed",
  });
  if (outcome === "revoked") {
    try {
      await auditRepo.create({
        eventId: makeId("aud"),
        agencyId: row.agencyId,
        incidentId: row.incidentId,
        actorId: "system:incident-closed",
        type: AUDIT_EVENT_TYPES.PINPOINT_LINK_REVOKED,
        details: { linkId: row.linkId, reason: "incident_closed", outcome, actorRole: "system" },
        createdAt: now,
        resourceType: "incident",
        resourceId: row.linkId,
      });
    } catch {
      /* non-fatal */
    }
  }
  throw new Error("SESSION_REVOKED");
}

function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function newOpaqueToken(): string {
  return randomBytes(32).toString("base64url");
}

function assertPinpointEnabled(): void {
  if (!env.enablePinpoint) throw new Error("PINPOINT_DISABLED");
  if (!env.pinpointLinksTable) throw new Error("PINPOINT_LINKS_TABLE_NOT_CONFIGURED");
}

function toPublicSession(row: PinpointLinkDdbItem): PinpointLinkPublicView {
  const last = row.pings.length ? row.pings[row.pings.length - 1]! : null;
  const sharingAllowed = row.status === "active" && Date.parse(row.expiresAt) > Date.now();
  return {
    status: row.status,
    expiresAt: row.expiresAt,
    sharingAllowed,
    updateCount: row.pings.length,
    lastAccepted: last
      ? {
          capturedAt: last.capturedAt,
          lat: last.lat,
          lng: last.lng,
          ...(last.accuracyM != null ? { accuracyM: last.accuracyM } : {}),
        }
      : null,
  };
}


export class PinpointService {
  async createLink(
    incidentId: string,
    user: UserContext,
    rawBody: unknown,
  ): Promise<{ linkId: string; token: string; publicUrl: string }> {
    assertPinpointEnabled();
    const body = createPinpointLinkBodySchema.parse(rawBody) as CreatePinpointLinkBody;
    const resolved = await resolveIncidentRead(incidentId, user);
    if (!resolved) throw new Error("NOT_FOUND");
    const { incident } = resolved;
    TenantAccessGuard.assertIncidentAccess(incident, user);

    const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const recent = (await linkRepo.listByIncident(incidentId, incident.agencyId, 80)).filter(
      (l) => l.createdAt >= since && l.status === "active",
    );
    if (recent.length >= PINPOINT_CONFIG.MAX_LINKS_PER_HOUR) {
      throw new Error("VALIDATION:Too many Pinpoint links in the last hour for this incident.");
    }

    const token = newOpaqueToken();
    const tokenHash = hashToken(token);
    const linkId = makeId("ppl");
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + PINPOINT_CONFIG.LINK_EXPIRY_MINUTES * 60 * 1000).toISOString();
    const ttl = Math.floor(Date.parse(expiresAt) / 1000) + 3600;

    const base =
      body.publicAppBaseUrl?.replace(/\/$/, "") ||
      env.pinpointPublicBaseUrl?.replace(/\/$/, "") ||
      env.silentTextPublicBaseUrl?.replace(/\/$/, "") ||
      "";
    if (!base) throw new Error("MISSING_PUBLIC_BASE_URL");

    const publicUrl = `${base}/pinpoint/t/${encodeURIComponent(token)}`;
    const msg = `NexCort iQ: help responders find you. Optional — tap to share your phone location once: ${publicUrl}`;

    const sms = await sendIncidentMediaLinkSms(
      await buildSmsFactoryEnvForAgency(incident.agencyId, { extraMock: env.pinpointSmsMock }),
      {
        toPhoneE164: body.callerPhoneE164,
        messageBody: msg,
        agencyId: incident.agencyId,
        incidentId,
        messageType: "pinpoint_location",
      },
    );

    const row: PinpointLinkDdbItem = {
      linkId,
      tokenHash,
      agencyId: incident.agencyId,
      incidentId,
      status: "active",
      createdAt: now,
      updatedAt: now,
      expiresAt,
      pings: [],
      callerPhoneE164: body.callerPhoneE164,
      channel: "sms",
      smsSentAt: sms.status === "sent" ? now : null,
      smsProviderRef: sms.messageId ?? null,
      ttl,
    };
    await linkRepo.put(row);

    await auditRepo.create({
      eventId: makeId("aud"),
      agencyId: incident.agencyId,
      incidentId,
      actorId: user.userId,
      type: AUDIT_EVENT_TYPES.PINPOINT_LINK_GENERATED,
      details: { linkId, smsStatus: sms.status },
      createdAt: now,
      resourceType: "incident",
      resourceId: linkId,
    });

    return { linkId, token, publicUrl };
  }

  /**
   * QR / public intake: create an active Pinpoint session without SMS.
   * Caller already opted in on the report page and will stream GPS via the public token.
   * Returns null when Pinpoint is disabled or misconfigured (intake must remain non-fatal).
   */
  async createInlineQrShare(opts: {
    agencyId: string;
    incidentId: string;
    rcli?: string;
    callerPhoneE164?: string | null;
    consentGrantedAt?: string | null;
  }): Promise<{ linkId: string; token: string; publicUrl: string } | null> {
    try {
      assertPinpointEnabled();
    } catch {
      return null;
    }
    const agencyId = opts.agencyId.trim();
    const incidentId = opts.incidentId.trim();
    if (!agencyId || !incidentId) return null;

    const token = newOpaqueToken();
    const tokenHash = hashToken(token);
    const linkId = makeId("ppl");
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + PINPOINT_CONFIG.LINK_EXPIRY_MINUTES * 60 * 1000).toISOString();
    const ttl = Math.floor(Date.parse(expiresAt) / 1000) + 3600;
    const phone =
      opts.callerPhoneE164 && /^\+[1-9]\d{6,14}$/.test(opts.callerPhoneE164.trim())
        ? opts.callerPhoneE164.trim()
        : "";

    const base =
      env.pinpointPublicBaseUrl?.replace(/\/$/, "") ||
      env.silentTextPublicBaseUrl?.replace(/\/$/, "") ||
      "";
    const publicUrl = base
      ? `${base}/pinpoint/t/${encodeURIComponent(token)}`
      : `/pinpoint/t/${encodeURIComponent(token)}`;

    const row: PinpointLinkDdbItem = {
      linkId,
      tokenHash,
      agencyId,
      incidentId,
      status: "active",
      createdAt: now,
      updatedAt: now,
      expiresAt,
      pings: [],
      callerPhoneE164: phone,
      channel: "browser",
      consentGrantedAt: opts.consentGrantedAt ?? now,
      smsSentAt: null,
      smsProviderRef: null,
      ttl,
    };
    await linkRepo.put(row);

    try {
      await auditRepo.create({
        eventId: makeId("aud"),
        agencyId,
        incidentId,
        actorId: "system:qr-intake",
        type: AUDIT_EVENT_TYPES.PINPOINT_LINK_GENERATED,
        details: {
          linkId,
          smsStatus: "skipped",
          source: "qr_inline",
          channel: "browser",
          rcli: opts.rcli ?? null,
          consentGrantedAt: opts.consentGrantedAt ?? now,
        },
        createdAt: now,
        resourceType: "incident",
        resourceId: linkId,
      });
    } catch {
      // non-fatal
    }

    return { linkId, token, publicUrl };
  }

  async listLinksBrief(incidentId: string, user: UserContext): Promise<{ items: PinpointLinkDispatcherBrief[] }> {
    assertPinpointEnabled();
    const resolved = await resolveIncidentRead(incidentId, user);
    let agencyId: string;
    if (resolved) {
      TenantAccessGuard.assertIncidentAccess(resolved.incident, user);
      agencyId = resolved.incident.agencyId;
    } else {
      // Campus / venue / QR-created sessions are not in the PSAP incidents table.
      agencyId = String(user.agencyId ?? "").trim();
      if (!agencyId) throw new Error("NOT_FOUND");
    }
    const items = await linkRepo.listByIncident(incidentId, agencyId, 50);
    if (!resolved && items.length === 0) throw new Error("NOT_FOUND");
    const brief: PinpointLinkDispatcherBrief[] = items.map((l) => ({
      linkId: l.linkId,
      status: l.status,
      createdAt: l.createdAt,
      expiresAt: l.expiresAt,
      smsSentAt: l.smsSentAt ?? null,
      lastPingAt: l.pings.length ? l.pings[l.pings.length - 1]!.capturedAt : null,
      channel: l.channel ?? null,
      consentGrantedAt: l.consentGrantedAt ?? null,
    }));
    return { items: brief };
  }

  async getDispatcherLink(incidentId: string, linkId: string, user: UserContext): Promise<PinpointLinkDispatcherDetail> {
    assertPinpointEnabled();
    const resolved = await resolveIncidentRead(incidentId, user);
    const row = await linkRepo.get(linkId);
    if (!row || row.incidentId !== incidentId) throw new Error("NOT_FOUND");
    if (resolved) {
      TenantAccessGuard.assertIncidentAccess(resolved.incident, user);
      if (row.agencyId !== resolved.incident.agencyId) throw new Error("NOT_FOUND");
    } else {
      const agencyId = String(user.agencyId ?? "").trim();
      if (!agencyId || row.agencyId !== agencyId) throw new Error("NOT_FOUND");
    }
    const locationStatusView = resolvePinpointIqLocationStatus({
      hasTrackingSession: true,
      sessionStatus: row.status,
      consentGrantedAt: row.consentGrantedAt ?? null,
      expiresAt: row.expiresAt,
      pings: row.pings,
    });
    return {
      linkId: row.linkId,
      status: row.status,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
      smsSentAt: row.smsSentAt ?? null,
      lastPingAt: row.pings.length ? row.pings[row.pings.length - 1]!.capturedAt : null,
      channel: row.channel ?? null,
      consentGrantedAt: row.consentGrantedAt ?? null,
      agencyId: row.agencyId,
      incidentId: row.incidentId,
      pings: row.pings,
      revokedAt: row.revokedAt ?? null,
      locationStatus: locationStatusView.status,
      locationStatusView,
    };
  }

  async revokeLink(incidentId: string, linkId: string, user: UserContext): Promise<{ ok: true }> {
    assertPinpointEnabled();
    const resolved = await resolveIncidentRead(incidentId, user);
    const row = await linkRepo.get(linkId);
    if (!row || row.incidentId !== incidentId) throw new Error("NOT_FOUND");
    if (resolved) {
      TenantAccessGuard.assertIncidentAccess(resolved.incident, user);
      if (row.agencyId !== resolved.incident.agencyId) throw new Error("NOT_FOUND");
    } else {
      const agencyId = String(user.agencyId ?? "").trim();
      if (!agencyId || row.agencyId !== agencyId) throw new Error("NOT_FOUND");
    }
    const now = new Date().toISOString();
    const outcome = await linkRepo.revokeIfActive(linkId, {
      revokedAt: now,
      updatedAt: now,
      revokedReason: "operator",
      revokedBy: user.userId,
    });
    if (outcome === "not_found") throw new Error("NOT_FOUND");
    // already_ended and revoked are both success (idempotent).
    try {
      await auditRepo.create({
        eventId: makeId("aud"),
        agencyId: row.agencyId,
        incidentId,
        actorId: user.userId,
        type: AUDIT_EVENT_TYPES.PINPOINT_LINK_REVOKED,
        details: {
          linkId,
          reason: "operator",
          outcome,
          actorRole: "operator",
        },
        createdAt: now,
        resourceType: "incident",
        resourceId: linkId,
      });
    } catch {
      /* non-fatal */
    }
    return { ok: true };
  }

  /**
   * Caller consent withdrawal — authorized solely by possession of the opaque token.
   * Idempotent: already revoked/expired links return ok.
   */
  async revokeByToken(
    token: string,
    rawBody: unknown,
  ): Promise<{ ok: true; alreadyEnded: boolean }> {
    assertPinpointEnabled();
    const body = pinpointPublicRevokeBodySchema.parse(rawBody ?? {});
    const tokenHash = hashToken(token);
    const row = await linkRepo.getByTokenHash(tokenHash);
    if (!row) throw new Error("NOT_FOUND");

    const now = new Date().toISOString();
    const reason = body.reason ?? "caller_stop";

    if (row.status === "revoked" || row.status === "expired") {
      try {
        await auditRepo.create({
          eventId: makeId("aud"),
          agencyId: row.agencyId,
          incidentId: row.incidentId,
          actorId: "caller:token",
          type: AUDIT_EVENT_TYPES.PINPOINT_LINK_REVOKED,
          details: {
            linkId: row.linkId,
            reason,
            outcome: "already_ended",
            actorRole: "caller",
          },
          createdAt: now,
          resourceType: "incident",
          resourceId: row.linkId,
        });
      } catch {
        /* non-fatal */
      }
      return { ok: true, alreadyEnded: true };
    }

    const outcome = await linkRepo.revokeIfActive(row.linkId, {
      revokedAt: now,
      updatedAt: now,
      revokedReason: reason,
      revokedBy: "caller:token",
    });
    if (outcome === "not_found") throw new Error("NOT_FOUND");

    try {
      await auditRepo.create({
        eventId: makeId("aud"),
        agencyId: row.agencyId,
        incidentId: row.incidentId,
        actorId: "caller:token",
        type: AUDIT_EVENT_TYPES.PINPOINT_LINK_REVOKED,
        details: {
          linkId: row.linkId,
          reason,
          outcome,
          actorRole: "caller",
        },
        createdAt: now,
        resourceType: "incident",
        resourceId: row.linkId,
      });
    } catch {
      /* non-fatal */
    }

    return { ok: true, alreadyEnded: outcome === "already_ended" };
  }

  async getPublicByToken(token: string): Promise<PinpointLinkPublicView> {
    assertPinpointEnabled();
    const tokenHash = hashToken(token);
    const row = await linkRepo.getByTokenHash(tokenHash);
    if (!row) throw new Error("NOT_FOUND");
    const now = Date.now();
    if (row.status === "revoked") throw new Error("SESSION_REVOKED");
    if (Date.parse(row.expiresAt) < now) {
      if (row.status !== "expired") {
        // Best-effort mark expired; GPS path uses conditional writes so this cannot resurrect.
        try {
          await linkRepo.put({ ...row, status: "expired", updatedAt: new Date().toISOString() });
        } catch {
          /* ignore */
        }
      }
      throw new Error("SESSION_EXPIRED");
    }
    // A link for a closed incident must not offer sharing at all.
    await revokeLinkIfIncidentClosed(row);
    return toPublicSession(row);
  }

  async captureLocation(token: string, rawBody: unknown): Promise<PinpointLinkPublicView> {
    assertPinpointEnabled();
    const parsed = pinpointLocationCaptureBodySchema.safeParse(rawBody);
    if (!parsed.success) throw new Error(`VALIDATION:${parsed.error.message}`);
    const body = parsed.data as PinpointLocationCaptureBody;
    const tokenHash = hashToken(token);
    const row = await linkRepo.getByTokenHash(tokenHash);
    if (!row) throw new Error("NOT_FOUND");
    if (row.status === "revoked") throw new Error("SESSION_REVOKED");
    const nowMs = Date.now();
    if (Date.parse(row.expiresAt) < nowMs) {
      throw new Error("SESSION_EXPIRED");
    }
    await revokeLinkIfIncidentClosed(row);

    // Browser/QR sessions record consent at create; GPS must never be accepted without it.
    // SMS sessions record consent on the first accepted share (tapping Allow + posting GPS).
    const channel = row.channel ?? "sms";
    const hasConsent = Boolean(row.consentGrantedAt);
    if (channel === "browser" && !hasConsent) {
      throw new Error("VALIDATION:Location consent is required before sharing.");
    }

    if (body.accuracyM != null) {
      if (body.accuracyM < PINPOINT_CONFIG.MIN_ACCURACY_METERS || body.accuracyM > PINPOINT_CONFIG.MAX_ACCURACY_METERS) {
        throw new Error("VALIDATION:accuracyM out of allowed range");
      }
    }
    const capturedAt = new Date().toISOString();
    const rateLimitCutoffIso = new Date(
      nowMs - PINPOINT_CONFIG.LOCATION_UPDATE_RATE_LIMIT_SECONDS * 1000,
    ).toISOString();
    const ping = {
      capturedAt,
      lat: body.lat,
      lng: body.lng,
      accuracyM: body.accuracyM,
      headingDeg: body.headingDeg,
      speedMps: body.speedMps,
      clientNote: body.clientNote,
    };
    const nextPings = [...row.pings, ping].slice(-80);
    const outcome = await linkRepo.appendPingIfActive(row.linkId, ping, nextPings, {
      updatedAt: capturedAt,
      expiresAtMustBeAfterIso: new Date(nowMs).toISOString(),
      rateLimitCutoffIso,
      recordConsentAt: hasConsent ? null : capturedAt,
    });
    if (outcome === "not_found") throw new Error("NOT_FOUND");
    if (outcome === "session_ended") {
      const current = await linkRepo.get(row.linkId);
      if (current?.status === "revoked") throw new Error("SESSION_REVOKED");
      throw new Error("SESSION_EXPIRED");
    }
    if (outcome === "rate_limited") {
      throw new Error("VALIDATION:Please wait before sending another location update.");
    }

    try {
      await auditRepo.create({
        eventId: makeId("aud"),
        agencyId: row.agencyId,
        incidentId: row.incidentId,
        type: AUDIT_EVENT_TYPES.PINPOINT_LOCATION_CAPTURED,
        details: {
          linkId: row.linkId,
          confidence: classifyLocationConfidence(body.accuracyM),
          consentRecorded: !hasConsent,
        },
        createdAt: capturedAt,
        resourceType: "incident",
        resourceId: row.linkId,
      });
    } catch {
      /* non-fatal */
    }

    return toPublicSession({
      ...row,
      pings: nextPings,
      updatedAt: capturedAt,
      lastPingAt: capturedAt,
      consentGrantedAt: row.consentGrantedAt ?? capturedAt,
      status: "active",
    });
  }
}
