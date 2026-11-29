import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import {
  BOT_TEMPLATE_VERSION,
  callAssistBotNeedsRebuild,
  CALL_ASSIST_BID_LINE_MATRIX,
  CALL_ASSIST_VERTICAL_LABELS,
  callAssistAdminConfigPatchSchema,
  callAssistCadPushBodySchema,
  callAssistDidClaimSchema,
  callAssistDidMappingSchema,
  callAssistDemoRunSchema,
  callAssistExternalAgencyUpsertSchema,
  callAssistForceTransferBodySchema,
  callAssistKnowledgeUpsertSchema,
  callAssistLegalHoldBodySchema,
  callAssistOnboardingInputSchema,
  callAssistRecordsRequestSchema,
  callAssistShiftPatchSchema,
  callAssistSurveySubmitSchema,
  callAssistUtteranceBodySchema,
  callAssistVoiceConfigPatchSchema,
  callAssistUiVerticalFromAgency,
  estimatedLexBotRebuildMinutes,
  initiateCallAssistSessionSchema,
  isCallAssistOnboardingComplete,
  greetingActivationBlockedReason,
  resolveGreetingConfig,
  buildGreeting,
  buildEscalationAnnouncement,
  mergeGreetingConfig,
  isCallAssistGreetingReady,
  isLexBotQuotaBlocking,
  LEX_BOT_QUOTA_CONSOLE_URL,
  isRcInternalOperator,
  resolveAgencyTaxonomy,
  resolveCadPushLabel,
  buildPsapAvailabilityNotice,
  withExternalRouteDefaults,
} from "rapid-cortex-shared";
import { AuthorizationService, AUDIT_EVENT_TYPES, type Permission } from "rapid-cortex-security";
import { ACCOUNT_INACTIVE_MESSAGE, getUserContext, isUserAccountActive } from "../../lib/auth.js";
import { withCorrelationHeaders } from "../../lib/correlation.js";
import { env } from "../../lib/env.js";
import { assertAIGateFeature } from "../../lib/ai-gate-check.js";
import { makeId } from "../../lib/ids.js";
import { requireAddon } from "../../middleware/requireAddon.js";
import {
  badRequest,
  badRequestFromZod,
  forbidden,
  notFound,
  ok,
  serverError,
  serviceUnavailable,
  unauthorized,
} from "../../lib/response.js";
import { AuditRepository } from "../../repositories/auditRepository.js";
import { callAssistStore } from "../../call-assist/store.js";
import { getOrCreateConfig, isWithinOperatingHours, patchConfig, CALL_ASSIST_SHIFT_TTL_MS } from "../../call-assist/config-service.js";
import { buildCallAssistAnalyticsDashboard } from "../../call-assist/analytics.js";
import {
  completeSession,
  initiateSession,
  processUtterance,
} from "../../call-assist/session-pipeline.js";
import { recordTransferAttempt } from "../../call-assist/transfer-ledger.js";
import { listDemoScenariosForAgency, runDemoScenario } from "../../call-assist/demo-runner.js";
import { callAssistOnboardingService } from "../../call-assist/onboarding/call-assist-onboarding-service.js";
import { enqueueAllAgencyRebuilds, enqueueBotRebuild } from "../../call-assist/lex/bot-rebuild-queue.js";
import { checkLexBotQuota, LexBotQuotaExhaustedError, readLexBotQuota } from "../../call-assist/lex/lex-quota.js";
import { syncAgencyVerticalClaims } from "../../lib/cognito.js";
import { tenantToVoiceConfig } from "../../call-assist/voice-config-map.js";
import { resolveCadProvider } from "../../call-assist/cad/resolve-provider.js";
import { evaluateRmsDraftGate } from "../../call-assist/rms/rms-draft.js";
import { loadCallAssistUiProfile } from "../../call-assist/build-ui-profile.js";
import {
  callAssistAgencyQueryForbidden,
  isPlatformCallAssistTenant,
  requestedCallAssistAgencyId,
  resolveCallAssistTenantAgencyId,
} from "../../call-assist/tenant-agency.js";
import { handleCallAssistP2 } from "./p2.js";
import { handleCallAssistP3 } from "./p3.js";
import { getMediaForConfirmation } from "../../call-assist/sms-channel/media-viewer.js";
import { sendStatusTransitionSms } from "../../call-assist/finalize-intake.js";

const authz = new AuthorizationService();
const auditRepo = new AuditRepository();
const requireCallAssistAddon = requireAddon("call_assist.module");

function parseBody(raw: string | undefined): unknown {
  try {
    return JSON.parse(raw ?? "{}");
  } catch {
    return null;
  }
}

function rest(path: string): string[] {
  const idx = path.indexOf("/api/call-assist/");
  const tail = idx >= 0 ? path.slice(idx + "/api/call-assist/".length) : "";
  return tail.split("/").filter(Boolean);
}

function requirePerm(user: { role: string; agencyId: string; userId: string }, perm: Permission) {
  if (!authz.canPerform(user, perm)) {
    const err = new Error("FORBIDDEN");
    throw err;
  }
}

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  try {
    if (!env.enableCallAssist || !env.callAssistTable) {
      return withCorrelationHeaders(event, serviceUnavailable("NexCort Connect is not enabled for this deployment"));
    }

    const user = await getUserContext(event);
    if (!user) return withCorrelationHeaders(event, unauthorized());
    if (!isUserAccountActive(user)) {
      return withCorrelationHeaders(event, unauthorized(ACCOUNT_INACTIVE_MESSAGE));
    }

    if (!isRcInternalOperator(user.role)) {
      const addonGate = await requireCallAssistAddon(event, user);
      if (addonGate) return withCorrelationHeaders(event, addonGate);
    }

    const requestedAgencyId = requestedCallAssistAgencyId(event);
    if (callAssistAgencyQueryForbidden(user, requestedAgencyId)) {
      return withCorrelationHeaders(event, forbidden());
    }
    const agencyId = resolveCallAssistTenantAgencyId(user, requestedAgencyId);

    const method = event.requestContext.http.method.toUpperCase();
    const path = event.rawPath ?? "";
    const parts = rest(path);
    const body = parseBody(event.body);
    if (event.body && body === null) return withCorrelationHeaders(event, badRequest("Invalid JSON"));

    if (method === "GET" && parts[0] === "bid-matrix") {
      requirePerm(user, "call_assist.session.view");
      return withCorrelationHeaders(event, ok({ items: CALL_ASSIST_BID_LINE_MATRIX }));
    }

    if (method === "GET" && parts[0] === "bots" && parts[1] === "quota") {
      requirePerm(user, "call_assist.bots.manage");
      const quota = await readLexBotQuota();
      return withCorrelationHeaders(
        event,
        ok({
          quota,
          templateVersion: BOT_TEMPLATE_VERSION,
          quotaBlocking: isLexBotQuotaBlocking(quota.currentBotCount, quota.limit),
          quotaConsoleUrl: LEX_BOT_QUOTA_CONSOLE_URL,
        }),
      );
    }

    if (method === "GET" && parts[0] === "bots" && parts.length === 1) {
      requirePerm(user, "call_assist.bots.manage");
      const [configs, quota] = await Promise.all([callAssistStore.listTenantConfigs(), readLexBotQuota()]);
      const bots = configs.map((config) => ({
        agencyId: config.agencyId,
        agencyDisplayName: config.agencyDisplayName || config.agencyName || config.agencyId,
        botName: config.lexBotName || null,
        status: config.lexBotStatus || "NOT_CREATED",
        templateVersion: config.lexBotTemplateVersion || null,
        current: config.lexBotTemplateVersion === BOT_TEMPLATE_VERSION,
        onboardingStatus: config.onboardingStatus || null,
      }));
      const provisioned = bots.filter((bot) => bot.botName || bot.status !== "NOT_CREATED").length;
      const currentBotCount = Math.max(quota.currentBotCount, provisioned);
      const fleetQuota = {
        ...quota,
        currentBotCount,
        headroom: Math.max(0, quota.limit - currentBotCount),
      };
      const pendingRebuilds = bots.filter((bot) => callAssistBotNeedsRebuild(bot)).length;
      return withCorrelationHeaders(
        event,
        ok({
          bots,
          quota: fleetQuota,
          templateVersion: BOT_TEMPLATE_VERSION,
          outdatedCount: bots.filter((bot) => bot.current === false && bot.status !== "NOT_CREATED").length,
          pendingRebuilds,
          estimatedRebuildMinutes: estimatedLexBotRebuildMinutes(pendingRebuilds),
          quotaBlocking: isLexBotQuotaBlocking(currentBotCount, quota.limit),
          quotaConsoleUrl: LEX_BOT_QUOTA_CONSOLE_URL,
        }),
      );
    }

    if (method === "POST" && parts[0] === "bots" && parts[1] === "rebuild-all-outdated") {
      requirePerm(user, "call_assist.bots.manage");
      const enqueued = await enqueueAllAgencyRebuilds();
      await auditRepo.create({
        eventId: makeId("audit"),
        agencyId: user.agencyId,
        actorId: user.userId,
        type: AUDIT_EVENT_TYPES.CALL_ASSIST_BOTS_REBUILD_ENQUEUED,
        details: { enqueued },
        createdAt: new Date().toISOString(),
        resourceType: "session",
        resourceId: "fleet",
      });
      return withCorrelationHeaders(event, ok({ enqueued }));
    }

    if (method === "POST" && parts[0] === "bots" && parts[2] === "rebuild" && parts[1]) {
      requirePerm(user, "call_assist.bots.manage");
      await enqueueBotRebuild(parts[1], BOT_TEMPLATE_VERSION, "MANUAL");
      await auditRepo.create({
        eventId: makeId("audit"),
        agencyId: parts[1],
        actorId: user.userId,
        type: AUDIT_EVENT_TYPES.CALL_ASSIST_BOTS_REBUILD_ENQUEUED,
        details: { agencyId: parts[1], reason: "MANUAL" },
        createdAt: new Date().toISOString(),
        resourceType: "session",
        resourceId: parts[1],
      });
      return withCorrelationHeaders(event, ok({ queued: true, agencyId: parts[1] }));
    }

    if (method === "POST" && parts[0] === "onboarding" && parts.length === 1) {
      requirePerm(user, "call_assist.bots.manage");
      const parsed = callAssistOnboardingInputSchema.safeParse(body);
      if (!parsed.success) return withCorrelationHeaders(event, badRequestFromZod(parsed.error));
      try {
        await checkLexBotQuota();
        await callAssistOnboardingService.onboardAgency({ ...parsed.data, createdBy: user.userId });
      } catch (err) {
        if (err instanceof LexBotQuotaExhaustedError) {
          return withCorrelationHeaders(event, serviceUnavailable(err.message));
        }
        throw err;
      }
      await auditRepo.create({
        eventId: makeId("audit"),
        agencyId: parsed.data.agencyId,
        actorId: user.userId,
        type: AUDIT_EVENT_TYPES.CALL_ASSIST_ONBOARDING_STARTED,
        details: { agencyDisplayName: parsed.data.agencyDisplayName },
        createdAt: new Date().toISOString(),
        resourceType: "session",
        resourceId: parsed.data.agencyId,
      });
      return withCorrelationHeaders(event, ok({ agencyId: parsed.data.agencyId, status: "DID_PENDING" }));
    }

    if (method === "GET" && parts[0] === "onboarding" && parts[1] && parts.length === 2) {
      requirePerm(user, "call_assist.bots.manage");
      const config = await callAssistStore.getConfig(parts[1]);
      if (!config) return withCorrelationHeaders(event, notFound("Onboarding not found"));
      return withCorrelationHeaders(
        event,
        ok({
          agencyId: parts[1],
          onboardingStatus: config.onboardingStatus ?? "PENDING",
          onboardingSteps: config.onboardingSteps ?? [],
          lexBotStatus: config.lexBotStatus ?? "NOT_CREATED",
          templateVersion: config.lexBotTemplateVersion ?? null,
        }),
      );
    }

    if (method === "POST" && parts[0] === "onboarding" && parts[2] === "did" && parts[1]) {
      requirePerm(user, "call_assist.bots.manage");
      const parsed = callAssistDidClaimSchema.safeParse(body);
      if (!parsed.success) return withCorrelationHeaders(event, badRequestFromZod(parsed.error));
      await callAssistOnboardingService.claimDid(parts[1], parsed.data.phoneNumber);
      return withCorrelationHeaders(event, ok({ agencyId: parts[1], onboardingStatus: "SMOKE_TEST_PENDING" }));
    }

    // RC-internal DID → agency mapping (no redeploy). Superadmin / rcadmin / rcitadmin only.
    if (
      (method === "PUT" || method === "POST") &&
      parts[0] === "admin" &&
      parts[1] === "did-mapping" &&
      parts.length === 2
    ) {
      if (!isRcInternalOperator(user.role)) {
        return withCorrelationHeaders(event, forbidden("RC internal operators only"));
      }
      const parsed = callAssistDidMappingSchema.safeParse(body);
      if (!parsed.success) return withCorrelationHeaders(event, badRequestFromZod(parsed.error));
      await callAssistStore.putDidLookup(parsed.data.phoneNumber, parsed.data.agencyId);
      await auditRepo.create({
        eventId: makeId("audit"),
        agencyId: parsed.data.agencyId,
        actorId: user.userId,
        type: AUDIT_EVENT_TYPES.CALL_ASSIST_ONBOARDING_STARTED,
        details: { didMapping: true, phoneNumber: parsed.data.phoneNumber },
        createdAt: new Date().toISOString(),
        resourceType: "session",
        resourceId: parsed.data.agencyId,
      });
      return withCorrelationHeaders(
        event,
        ok({ phoneNumber: parsed.data.phoneNumber, agencyId: parsed.data.agencyId }),
      );
    }

    if (method === "POST" && parts[0] === "onboarding" && parts[2] === "retry" && parts[1]) {
      requirePerm(user, "call_assist.bots.manage");
      await callAssistOnboardingService.retry(parts[1], user.userId);
      return withCorrelationHeaders(event, ok({ agencyId: parts[1] }));
    }

    if (method === "GET" && parts[0] === "voice-config" && parts[1]) {
      requirePerm(user, "call_assist.admin.config");
      const config = await callAssistStore.getConfig(parts[1]);
      if (!config) return withCorrelationHeaders(event, notFound("Voice config not found"));
      if (!isRcInternalOperator(user.role) && user.agencyId !== parts[1]) {
        return withCorrelationHeaders(event, forbidden());
      }
      return withCorrelationHeaders(event, ok({ config: tenantToVoiceConfig(config) }));
    }

    if (method === "PATCH" && parts[0] === "voice-config" && parts[1]) {
      requirePerm(user, "call_assist.admin.config");
      if (!isRcInternalOperator(user.role) && user.agencyId !== parts[1]) {
        return withCorrelationHeaders(event, forbidden());
      }
      const parsed = callAssistVoiceConfigPatchSchema.safeParse(body);
      if (!parsed.success) return withCorrelationHeaders(event, badRequestFromZod(parsed.error));
      const current = await getOrCreateConfig(parts[1]);
      const localesChanged = Boolean(parsed.data.supportedLocales);
      await callAssistStore.putConfig({
        ...current,
        agencyDisplayName: parsed.data.agencyDisplayName ?? current.agencyDisplayName,
        agencyName: parsed.data.agencyDisplayName ?? current.agencyName,
        agencyShortName: parsed.data.agencyShortName ?? current.agencyShortName,
        shortName: parsed.data.agencyShortName ?? current.shortName,
        agencyTypeLabel: parsed.data.agencyTypeLabel ?? current.agencyTypeLabel,
        officerLabel: parsed.data.officerLabel ?? current.officerLabel,
        nonEmergencyWebsite: parsed.data.nonEmergencyWebsite ?? current.nonEmergencyWebsite,
        onlineReportUrl: parsed.data.onlineReportPortalUrl ?? current.onlineReportUrl,
        carfaxPortalUrl: parsed.data.carfaxPortalUrl ?? current.carfaxPortalUrl,
        disclosureText: parsed.data.disclosureText ?? current.disclosureText,
        supportedLocales: parsed.data.supportedLocales ?? current.supportedLocales,
        updatedAt: new Date().toISOString(),
      });
      if (localesChanged) {
        await enqueueBotRebuild(parts[1], BOT_TEMPLATE_VERSION, "LOCALE_ADDED");
      }
      return withCorrelationHeaders(event, ok({ updated: true, rebuildQueued: localesChanged }));
    }

    if (isPlatformCallAssistTenant(agencyId)) {
      return withCorrelationHeaders(event, badRequest("Select an agency"));
    }

    if (method === "GET" && parts[0] === "ui-profile") {
      requirePerm(user, "call_assist.session.view");
      const profile = await loadCallAssistUiProfile(user, agencyId);
      return withCorrelationHeaders(event, ok({ profile }));
    }

    if (method === "GET" && parts[0] === "config" && parts.length === 1) {
      requirePerm(user, "call_assist.session.view");
      const config = await getOrCreateConfig(agencyId);
      const shift = await callAssistStore.getShift(agencyId);
      const vertical = callAssistUiVerticalFromAgency({
        vertical: config.vertical ?? config.uiVertical,
        uiVertical: config.uiVertical,
        agencyId,
      });
      const labels = CALL_ASSIST_VERTICAL_LABELS[vertical];
      return withCorrelationHeaders(
        event,
        ok({
          agencyId,
          config,
          taxonomy: resolveAgencyTaxonomy(config),
          currentShift: shift?.currentShift ?? null,
          onboardingComplete: isCallAssistOnboardingComplete(config),
          greetingReady: isCallAssistGreetingReady(resolveGreetingConfig(config)),
          greetingActivationBlocked: greetingActivationBlockedReason(resolveGreetingConfig(config)),
          agencyName: config.agencyName ?? null,
          agencyShortName: config.agencyShortName ?? config.shortName ?? null,
          callerIdLabel: labels.callerIdLabel,
          locationLabel: labels.locationLabel,
          escalationLabel: labels.escalationLabel,
          transferTarget: labels.transferTarget,
          statLabel2: labels.statLabel2,
          cadProviderLabel: resolveCadPushLabel(config.cadProviderId, config.cadProviderLabel),
        }),
      );
    }

    if (method === "GET" && parts[0] === "shift") {
      requirePerm(user, "call_assist.session.view");
      const shift = await callAssistStore.getShift(agencyId);
      return withCorrelationHeaders(event, ok({ currentShift: shift?.currentShift ?? null, shift }));
    }

    if (method === "PATCH" && parts[0] === "shift") {
      requirePerm(user, "call_assist.session.takeover");
      const parsed = callAssistShiftPatchSchema.safeParse(body ?? {});
      if (!parsed.success) return withCorrelationHeaders(event, badRequestFromZod(parsed.error));
      const now = Date.now();
      const row = {
        agencyId: agencyId,
        currentShift: parsed.data.currentShift.trim(),
        setBy: user.userId,
        setAt: new Date(now).toISOString(),
        expiresAt: new Date(now + CALL_ASSIST_SHIFT_TTL_MS).toISOString(),
      };
      await callAssistStore.putShift(row);
      return withCorrelationHeaders(event, ok({ currentShift: row.currentShift, shift: row }));
    }

    if (method === "GET" && parts[0] === "schedule") {
      requirePerm(user, "call_assist.session.view");
      const config = await getOrCreateConfig(agencyId);
      const open = isWithinOperatingHours(config);
      const onboarded = config.onboardingComplete !== false;
      return withCorrelationHeaders(
        event,
        ok({
          open,
          hours: config.operatingHours,
          onboardingComplete: onboarded,
          notice: buildPsapAvailabilityNotice({
            product: "psap",
            callAssistOnboarded: onboarded,
            withinHours: open,
            agencyName: config.agencyDisplayName ?? config.agencyName ?? config.shortName,
          }),
        }),
      );
    }

    if (method === "GET" && parts[0] === "sessions" && parts.length === 1) {
      requirePerm(user, "call_assist.session.view");
      const openOnly = event.queryStringParameters?.status !== "done";
      const items = await callAssistStore.listSessions(agencyId, openOnly, 100);
      return withCorrelationHeaders(event, ok({ items, count: items.length }));
    }

    if (method === "POST" && parts[0] === "sessions" && parts.length === 1) {
      requirePerm(user, "call_assist.session.view");
      const parsed = initiateCallAssistSessionSchema.safeParse(body ?? {});
      if (!parsed.success) return withCorrelationHeaders(event, badRequestFromZod(parsed.error));
      const gate = await assertAIGateFeature(agencyId, "callHandling");
      if (!gate.allowed) {
        return withCorrelationHeaders(
          event,
          ok({
            aiDisabled: true,
            result: null,
            message: "NexCort Connect AI disabled — transfer / human paths remain available",
          }),
        );
      }
      const session = await initiateSession({
        agencyId: agencyId,
        actorId: user.userId,
        ...parsed.data,
      });
      return withCorrelationHeaders(event, ok({ session }));
    }

    if (method === "GET" && parts[0] === "sessions" && parts.length === 2 && parts[1]) {
      requirePerm(user, "call_assist.session.view");
      const session = await callAssistStore.getSession(agencyId, parts[1]);
      if (!session) return withCorrelationHeaders(event, notFound("Session not found"));
      return withCorrelationHeaders(event, ok({ session, handoff: session.transfer }));
    }

    if (method === "POST" && parts[0] === "sessions" && parts[2] === "utterances") {
      requirePerm(user, "call_assist.session.view");
      const parsed = callAssistUtteranceBodySchema.safeParse({
        ...(typeof body === "object" && body ? body : {}),
        sessionId: parts[1],
      });
      if (!parsed.success) return withCorrelationHeaders(event, badRequestFromZod(parsed.error));
      const gate = await assertAIGateFeature(agencyId, "callHandling");
      if (!gate.allowed) {
        return withCorrelationHeaders(
          event,
          ok({
            aiDisabled: true,
            result: null,
            message: "NexCort Connect AI disabled for this agency",
          }),
        );
      }
      const result = await processUtterance({
        agencyId: agencyId,
        actorId: user.userId,
        sessionId: parsed.data.sessionId,
        text: parsed.data.text,
        speaker: parsed.data.speaker,
        speakerId: parsed.data.speakerId,
        participantRole: parsed.data.participantRole,
      });
      return withCorrelationHeaders(event, ok(result));
    }

    if (method === "POST" && parts[0] === "sessions" && parts[2] === "complete") {
      requirePerm(user, "call_assist.session.view");
      const session = await completeSession(agencyId, parts[1], user.userId);
      return withCorrelationHeaders(event, ok({ session }));
    }

    if (method === "POST" && parts[0] === "sessions" && parts[2] === "transfer") {
      requirePerm(user, "call_assist.transfer.force");
      const parsed = callAssistForceTransferBodySchema.safeParse({
        ...(typeof body === "object" && body ? body : {}),
        sessionId: parts[1],
      });
      if (!parsed.success) return withCorrelationHeaders(event, badRequestFromZod(parsed.error));
      const session = await callAssistStore.getSession(agencyId, parsed.data.sessionId);
      if (!session) return withCorrelationHeaders(event, notFound("Session not found"));
      const dest = parsed.data.destinationType;
      if (dest === "EMERGENCY_911") session.state = "TRANSFERRING_911";
      else if (dest === "EXTERNAL_AGENCY" || dest === "PHONE_NUMBER") session.state = "TRANSFERRING_EXTERNAL";
      else session.state = "TRANSFERRING_HUMAN";
      session.continueAiConversation = false;
      session.updatedAt = new Date().toISOString();
      const destType = dest ?? "CALL_TAKER";

      const config = await getOrCreateConfig(agencyId);
      const queueArn =
        destType === "EMERGENCY_911"
          ? config.connectEmergencyQueueArn?.trim() ||
            process.env.CALL_ASSIST_EMERGENCY_QUEUE_ARN?.trim() ||
            ""
          : config.connectQueueArn?.trim() ||
            process.env.CALL_ASSIST_PRIMARY_QUEUE_ARN?.trim() ||
            "";

      let connectTransfer: { ok: boolean; reason: string; contactId?: string } | undefined;
      if (session.connectContactId && queueArn && session.source !== "DEMO") {
        const { AmazonConnectProvider } = await import("../../call-assist/telephony/amazon-connect.js");
        const telephony = new AmazonConnectProvider();
        connectTransfer = await telephony.transferActiveContact({
          contactId: session.connectContactId,
          queueArnOrId: queueArn,
          demo: false,
        });
      } else if (session.source === "DEMO") {
        connectTransfer = { ok: true, reason: "demo_advisory_transfer" };
      } else if (!session.connectContactId) {
        connectTransfer = { ok: false, reason: "no_live_connect_contact" };
      } else {
        connectTransfer = { ok: false, reason: "queue_not_configured" };
      }

      const xfer = await recordTransferAttempt({
        agencyId,
        sessionId: session.sessionId,
        actorId: user.userId,
        destinationType: destType,
        destinationId: destType,
        destinationDisplay: destType,
        channel: destType === "PHONE_NUMBER" ? "PSTN" : "QUEUE",
        outcome: connectTransfer.ok ? "INITIATED" : "FAILED",
        failureReason: connectTransfer.ok
          ? parsed.data.reason
          : `${parsed.data.reason} (${connectTransfer.reason})`,
      });
      session.lastTransferOutcome = xfer.outcome;
      await callAssistStore.putSession(session);
      await auditRepo.create({
        eventId: makeId("audit"),
        agencyId: agencyId,
        actorId: user.userId,
        type:
          dest === "EMERGENCY_911"
            ? AUDIT_EVENT_TYPES.CALL_ASSIST_EMERGENCY_TRANSFER
            : dest === "EXTERNAL_AGENCY" || dest === "PHONE_NUMBER"
              ? AUDIT_EVENT_TYPES.CALL_ASSIST_EXTERNAL_TRANSFER
              : AUDIT_EVENT_TYPES.CALL_ASSIST_HUMAN_TRANSFER,
        details: {
          reason: parsed.data.reason,
          destinationType: dest ?? "CALL_TAKER",
          connectTransferOk: connectTransfer.ok,
          connectTransferReason: connectTransfer.reason,
          connectContactId: session.connectContactId,
        },
        createdAt: session.updatedAt,
        resourceType: "session",
        resourceId: session.sessionId,
      });
      return withCorrelationHeaders(
        event,
        ok({
          session,
          connectTransfer,
          // Advisory-only when no live ContactId — Lex/Contact Flow still owns PSTN path
          advisoryOnly: !session.connectContactId || session.source === "DEMO",
        }),
      );
    }

    if (method === "POST" && parts[0] === "sessions" && parts[2] === "cad-push") {
      requirePerm(user, "call_assist.cad.push");
      const parsed = callAssistCadPushBodySchema.safeParse({
        ...(typeof body === "object" && body ? body : {}),
        sessionId: parts[1],
      });
      if (!parsed.success) return withCorrelationHeaders(event, badRequestFromZod(parsed.error));
      const session = await callAssistStore.getSession(agencyId, parsed.data.sessionId);
      if (!session) return withCorrelationHeaders(event, notFound("Session not found"));
      const config = await getOrCreateConfig(agencyId);
      const cad = resolveCadProvider(config.cadProviderId, config.cadNatureMapping);
      const result = await cad.createIncident(
        {
          agencyId: agencyId,
          intake: session.intake,
          classification: session.triage?.primaryClassification ?? "UNKNOWN",
          location: { text: session.intake.locationText, lat: session.intake.locationLat, lng: session.intake.locationLng },
        },
        {
          humanReviewApproved: true,
          actorId: user.userId,
          demo: session.source === "DEMO",
        },
      );
      session.cadPushStatus = result.reason;
      session.cadIncidentId = result.cadIncidentId;
      session.updatedAt = new Date().toISOString();
      await callAssistStore.putSession(session);
      await auditRepo.create({
        eventId: makeId("audit"),
        agencyId: agencyId,
        actorId: user.userId,
        type: result.blocked
          ? AUDIT_EVENT_TYPES.CALL_ASSIST_CAD_PUSH_BLOCKED
          : AUDIT_EVENT_TYPES.CALL_ASSIST_CAD_PUSH_SUBMITTED,
        details: { ...result, sessionId: session.sessionId },
        createdAt: session.updatedAt,
        resourceType: "session",
        resourceId: session.sessionId,
      });
      return withCorrelationHeaders(event, ok({ result, session }));
    }

    if (method === "POST" && parts[0] === "sessions" && parts[2] === "rms-draft") {
      requirePerm(user, "call_assist.cad.push");
      const session = await callAssistStore.getSession(agencyId, parts[1]);
      if (!session) return withCorrelationHeaders(event, notFound("Session not found"));
      const result = evaluateRmsDraftGate({
        rmsDraftEnabled: env.enableCallAssistRmsDraft,
        humanReviewApproved: true,
        demo: session.source === "DEMO",
      });
      session.rmsDraftStatus = result.reason;
      session.updatedAt = new Date().toISOString();
      await callAssistStore.putSession(session);
      return withCorrelationHeaders(event, ok({ result, session }));
    }

    if (method === "POST" && parts[0] === "sessions" && parts[2] === "survey") {
      requirePerm(user, "call_assist.session.view");
      const parsed = callAssistSurveySubmitSchema.safeParse({
        ...(typeof body === "object" && body ? body : {}),
        sessionId: parts[1],
      });
      if (!parsed.success) return withCorrelationHeaders(event, badRequestFromZod(parsed.error));
      const now = new Date().toISOString();
      await callAssistStore.putSurvey({
        agencyId: agencyId,
        sessionId: parsed.data.sessionId,
        score: parsed.data.score,
        channel: parsed.data.channel,
        comment: parsed.data.comment,
        createdAt: now,
      });
      await auditRepo.create({
        eventId: makeId("audit"),
        agencyId: agencyId,
        actorId: user.userId,
        type: AUDIT_EVENT_TYPES.CALL_ASSIST_SURVEY_RECORDED,
        details: { score: parsed.data.score, channel: parsed.data.channel },
        createdAt: now,
        resourceType: "session",
        resourceId: parsed.data.sessionId,
      });
      return withCorrelationHeaders(event, ok({ ok: true }));
    }

    if (method === "POST" && parts[0] === "sessions" && parts[2] === "legal-hold") {
      requirePerm(user, "call_assist.legal_hold.manage");
      const parsed = callAssistLegalHoldBodySchema.safeParse({
        ...(typeof body === "object" && body ? body : {}),
        sessionId: parts[1],
      });
      if (!parsed.success) return withCorrelationHeaders(event, badRequestFromZod(parsed.error));
      const session = await callAssistStore.getSession(agencyId, parsed.data.sessionId);
      if (!session) return withCorrelationHeaders(event, notFound("Session not found"));
      session.legalHold = parsed.data.hold;
      session.updatedAt = new Date().toISOString();
      await callAssistStore.putSession(session);
      await auditRepo.create({
        eventId: makeId("audit"),
        agencyId: agencyId,
        actorId: user.userId,
        type: AUDIT_EVENT_TYPES.CALL_ASSIST_LEGAL_HOLD,
        details: { hold: parsed.data.hold, reason: parsed.data.reason },
        createdAt: session.updatedAt,
        resourceType: "session",
        resourceId: session.sessionId,
      });
      return withCorrelationHeaders(event, ok({ session }));
    }

    if (method === "GET" && parts[0] === "handoff" && parts[1]) {
      requirePerm(user, "call_assist.session.view");
      const session = await callAssistStore.getSession(agencyId, parts[1]);
      if (!session) return withCorrelationHeaders(event, notFound("Session not found"));
      return withCorrelationHeaders(event, ok({ handoff: session.transfer, session }));
    }

    if (method === "GET" && parts[0] === "admin" && parts[1] === "greeting" && parts[2] === "preview") {
      requirePerm(user, "call_assist.admin.config");
      const config = await getOrCreateConfig(agencyId);
      const qs = event.queryStringParameters ?? {};
      const stored = resolveGreetingConfig(config);
      const draft = mergeGreetingConfig(stored, {
        ...(qs.mode === "hang_up" || qs.mode === "stay_on_line" || qs.mode === "custom" ? { mode: qs.mode } : {}),
        ...(qs.cityName !== undefined ? { cityName: qs.cityName } : {}),
        ...(qs.agencyName !== undefined ? { agencyName: qs.agencyName } : {}),
        ...(qs.lineDescription !== undefined ? { lineDescription: qs.lineDescription } : {}),
        ...(qs.customGreetingText !== undefined ? { customGreetingText: qs.customGreetingText } : {}),
        ...(qs.escalationMode === "announce_and_transfer" ||
        qs.escalationMode === "announce_and_end" ||
        qs.escalationMode === "silent_transfer"
          ? { escalationMode: qs.escalationMode }
          : {}),
        ...(qs.escalationAnnouncementText !== undefined
          ? { escalationAnnouncementText: qs.escalationAnnouncementText }
          : {}),
        ...(qs.spanishGreeting !== undefined
          ? { localizedGreetings: { ...(stored.localizedGreetings ?? {}), "es-US": qs.spanishGreeting } }
          : {}),
      });
      const locale = qs.locale ?? "en-US";
      return withCorrelationHeaders(
        event,
        ok({
          locale,
          greeting: buildGreeting(draft, locale),
          greetings: {
            "en-US": buildGreeting(draft, "en-US"),
            "es-US": buildGreeting(draft, "es-US"),
          },
          escalationAnnouncement: buildEscalationAnnouncement(draft, locale),
          escalationAnnouncements: {
            "en-US": buildEscalationAnnouncement(draft, "en-US"),
            "es-US": buildEscalationAnnouncement(draft, "es-US"),
          },
          greetingReady: isCallAssistGreetingReady(draft),
          greetingActivationBlocked: greetingActivationBlockedReason(draft),
          config: draft,
        }),
      );
    }

    if (method === "GET" && parts[0] === "admin" && parts[1] === "config") {
      requirePerm(user, "call_assist.admin.config");
      const config = await getOrCreateConfig(agencyId);
      return withCorrelationHeaders(event, ok({ config }));
    }

    if (method === "PATCH" && parts[0] === "admin" && parts[1] === "config") {
      requirePerm(user, "call_assist.admin.config");
      const parsed = callAssistAdminConfigPatchSchema.safeParse(body ?? {});
      if (!parsed.success) return withCorrelationHeaders(event, badRequestFromZod(parsed.error));
      const { externalTransferList, ...configPatchIn } = parsed.data;
      const verticalRequested = configPatchIn.vertical ?? configPatchIn.uiVertical;
      const canSetVertical = isRcInternalOperator(user.role);
      const configPatch = { ...configPatchIn };
      if (!canSetVertical) {
        delete configPatch.vertical;
        delete configPatch.uiVertical;
      }
      let config;
      try {
        config = await patchConfig(agencyId, {
          ...configPatch,
          carfaxPortalUrl: configPatch.carfaxPortalUrl ?? undefined,
          onlineReportUrl: configPatch.onlineReportUrl ?? undefined,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (message.startsWith("TAXONOMY_LOCK:")) {
          return withCorrelationHeaders(event, badRequest(message.replace("TAXONOMY_LOCK:", "")));
        }
        if (message.startsWith("GREETING_REQUIRED:")) {
          return withCorrelationHeaders(event, badRequest(message.replace("GREETING_REQUIRED:", "")));
        }
        throw err;
      }
      if (externalTransferList !== undefined) {
        const existing = await callAssistStore.listExternal(agencyId);
        const keep = new Set(externalTransferList.map((e) => e.id));
        for (const row of existing) {
          if (!keep.has(row.externalAgencyId)) {
            await callAssistStore.deleteExternal(agencyId, row.externalAgencyId);
          }
        }
        for (const entry of externalTransferList) {
          await callAssistStore.putExternal(
            withExternalRouteDefaults({
              agencyId: agencyId,
              externalAgencyId: entry.id,
              externalAgencyName: entry.name,
              phoneNumber: entry.number ?? "",
              sipUri: entry.sipUri ?? undefined,
              description: "",
              transferType: "WARM",
              afterHoursMessage: entry.afterHoursMessage ?? undefined,
              callerExperienceScript:
                entry.warmTransferScript?.trim() || `I'm transferring you to ${entry.name} now.`,
              transferSummaryTemplate:
                "Warm transfer. Issue: {issue}. Callback: {callback}. Location: {location}.",
              enabled: true,
              triageClassifications: entry.acceptedCallTypes ?? [],
              acceptedCallTypes: entry.acceptedCallTypes,
              fallbackPhoneNumber: entry.fallbackNumber ?? undefined,
              hoursAllDay: true,
              afterHoursPolicy: "human",
              transferFailurePolicy: entry.fallbackNumber?.trim() ? "fallback" : "human",
              maxAttempts: 2,
            }),
          );
        }
      }
      let cognitoSynced = 0;
      if (canSetVertical && verticalRequested) {
        try {
          cognitoSynced = await syncAgencyVerticalClaims(agencyId, verticalRequested);
        } catch (err) {
          console.error("call-assist agencyVertical cognito sync", err);
        }
      }
      await auditRepo.create({
        eventId: makeId("audit"),
        agencyId: agencyId,
        actorId: user.userId,
        type: AUDIT_EVENT_TYPES.CALL_ASSIST_CONFIG_UPDATED,
        details: {
          keys: Object.keys(parsed.data),
          ...(parsed.data.callAssistGreeting?.assistantName !== undefined
            ? { assistantName: parsed.data.callAssistGreeting.assistantName || "default" }
            : {}),
          ...(verticalRequested && canSetVertical
            ? { agencyVertical: verticalRequested, cognitoSynced }
            : {}),
        },
        createdAt: new Date().toISOString(),
        resourceType: "agency",
        resourceId: agencyId,
      });
      return withCorrelationHeaders(event, ok({ config }));
    }

    if (method === "GET" && parts[0] === "external-agencies") {
      requirePerm(user, "call_assist.admin.config");
      const items = await callAssistStore.listExternal(agencyId);
      return withCorrelationHeaders(event, ok({ items }));
    }

    if (method === "POST" && parts[0] === "external-agencies") {
      requirePerm(user, "call_assist.admin.config");
      const parsed = callAssistExternalAgencyUpsertSchema.safeParse(body ?? {});
      if (!parsed.success) return withCorrelationHeaders(event, badRequestFromZod(parsed.error));
      const row = withExternalRouteDefaults({
        agencyId: agencyId,
        externalAgencyId: parsed.data.externalAgencyId ?? makeId("ext"),
        externalAgencyName: parsed.data.externalAgencyName,
        phoneNumber: parsed.data.phoneNumber,
        sipUri: parsed.data.sipUri,
        description: parsed.data.description,
        transferType: parsed.data.transferType,
        afterHoursMessage: parsed.data.afterHoursMessage,
        afterHoursAlternative: parsed.data.afterHoursAlternative,
        callerExperienceScript: parsed.data.callerExperienceScript,
        transferSummaryTemplate: parsed.data.transferSummaryTemplate,
        enabled: parsed.data.enabled,
        triageClassifications: parsed.data.triageClassifications,
        acceptedCallTypes: parsed.data.acceptedCallTypes ?? parsed.data.triageClassifications,
        hoursTimezone: parsed.data.hoursTimezone,
        hoursAllDay: parsed.data.hoursAllDay,
        afterHoursPolicy: parsed.data.afterHoursPolicy,
        fallbackPhoneNumber: parsed.data.fallbackPhoneNumber,
        fallbackSipUri: parsed.data.fallbackSipUri,
        transferFailurePolicy: parsed.data.transferFailurePolicy,
        maxAttempts: parsed.data.maxAttempts,
      });
      await callAssistStore.putExternal(row);
      return withCorrelationHeaders(event, ok({ agency: row }));
    }

    if (method === "DELETE" && parts[0] === "external-agencies" && parts[1]) {
      requirePerm(user, "call_assist.admin.config");
      await callAssistStore.deleteExternal(agencyId, parts[1]);
      return withCorrelationHeaders(event, ok({ ok: true }));
    }

    if (method === "GET" && parts[0] === "knowledge") {
      requirePerm(user, "call_assist.knowledge.manage");
      const items = await callAssistStore.listAllKnowledge(agencyId);
      return withCorrelationHeaders(event, ok({ items }));
    }

    if (method === "POST" && parts[0] === "knowledge") {
      requirePerm(user, "call_assist.knowledge.manage");
      const parsed = callAssistKnowledgeUpsertSchema.safeParse(body ?? {});
      if (!parsed.success) return withCorrelationHeaders(event, badRequestFromZod(parsed.error));
      const row = await callAssistStore.putKnowledge({
        agencyId: agencyId,
        articleId: parsed.data.articleId ?? makeId("kb"),
        title: parsed.data.title,
        body: parsed.data.body,
        tags: parsed.data.tags,
        enabled: parsed.data.enabled,
        source: parsed.data.source,
        sourceType: parsed.data.sourceType ?? "manual",
        updatedAt: new Date().toISOString(),
      });
      return withCorrelationHeaders(event, ok({ article: row }));
    }

    if (method === "DELETE" && parts[0] === "knowledge" && parts[1]) {
      requirePerm(user, "call_assist.knowledge.manage");
      await callAssistStore.deleteKnowledge(agencyId, parts[1]);
      return withCorrelationHeaders(event, ok({ ok: true }));
    }

    if (method === "GET" && parts[0] === "retention") {
      requirePerm(user, "call_assist.retention.manage");
      const config = await getOrCreateConfig(agencyId);
      return withCorrelationHeaders(
        event,
        ok({ retention: config.retention, lastRun: config.retentionLastRun ?? null }),
      );
    }

    if (method === "GET" && parts[0] === "records-requests") {
      requirePerm(user, "call_assist.records.request");
      const items = await callAssistStore.listRecordsRequests(agencyId);
      return withCorrelationHeaders(event, ok({ items }));
    }

    if (method === "POST" && parts[0] === "records-requests") {
      requirePerm(user, "call_assist.records.request");
      const parsed = callAssistRecordsRequestSchema.safeParse(body ?? {});
      if (!parsed.success) return withCorrelationHeaders(event, badRequestFromZod(parsed.error));
      const now = new Date().toISOString();
      const row = {
        agencyId: agencyId,
        requestId: makeId("prr"),
        requestorName: parsed.data.requestorName,
        requestorEmail: parsed.data.requestorEmail,
        dateFrom: parsed.data.dateFrom,
        dateTo: parsed.data.dateTo,
        notes: parsed.data.notes,
        sessionIds: parsed.data.sessionIds,
        status: "OPEN" as const,
        createdAt: now,
        updatedAt: now,
        actorId: user.userId,
      };
      await callAssistStore.putRecordsRequest(row);
      await auditRepo.create({
        eventId: makeId("audit"),
        agencyId: agencyId,
        actorId: user.userId,
        type: AUDIT_EVENT_TYPES.CALL_ASSIST_RECORDS_REQUEST,
        details: { requestId: row.requestId },
        createdAt: now,
        resourceType: "agency",
        resourceId: row.requestId,
      });
      return withCorrelationHeaders(event, ok({ request: row }));
    }

    if (method === "GET" && parts[0] === "demo" && parts[1] === "scenarios") {
      requirePerm(user, "call_assist.demo.run");
      const items = await listDemoScenariosForAgency(agencyId);
      return withCorrelationHeaders(event, ok({ items }));
    }

    if (method === "POST" && parts[0] === "demo" && parts[1] === "run") {
      requirePerm(user, "call_assist.demo.run");
      const parsed = callAssistDemoRunSchema.safeParse(body ?? {});
      if (!parsed.success) return withCorrelationHeaders(event, badRequestFromZod(parsed.error));
      const result = await runDemoScenario({
        agencyId: agencyId,
        actorId: user.userId,
        scenarioId: parsed.data.scenarioId,
      });
      return withCorrelationHeaders(event, ok({ result }));
    }

    if (method === "GET" && parts[0] === "call-records" && parts.length === 1) {
      requirePerm(user, "call_assist.session.view");
      const date =
        event.queryStringParameters?.date?.trim() || new Date().toISOString().slice(0, 10);
      const items = await callAssistStore.listCallRecordsByAgencyDate(agencyId, date, 100);
      return withCorrelationHeaders(event, ok({ items, date }));
    }

    if (method === "GET" && parts[0] === "call-records" && parts.length === 2 && parts[1]) {
      requirePerm(user, "call_assist.session.view");
      const confirmation = decodeURIComponent(parts[1]);
      let record = await callAssistStore.getCallRecordByConfirmation(agencyId, confirmation);
      if (!record) {
        const session = await callAssistStore.findSessionByCaseNumber(agencyId, confirmation);
        if (session?.caseNumber) {
          record = await callAssistStore.getCallRecordByConfirmation(agencyId, session.caseNumber);
        }
      }
      if (!record) return withCorrelationHeaders(event, notFound("Call record not found"));
      return withCorrelationHeaders(event, ok({ record }));
    }

    if (method === "GET" && parts[0] === "call-records" && parts[2] === "media" && parts[1]) {
      requirePerm(user, "call_assist.session.view");
      const confirmation = decodeURIComponent(parts[1]);
      const media = await getMediaForConfirmation(agencyId, confirmation);
      return withCorrelationHeaders(event, ok({ confirmationNumber: confirmation, media, count: media.length }));
    }

    if (method === "POST" && parts[0] === "call-records" && parts[2] === "acknowledge" && parts[1]) {
      requirePerm(user, "call_assist.session.view");
      const confirmation = decodeURIComponent(parts[1]);
      const updated = await callAssistStore.updateCallRecordStatus({
        agencyId,
        confirmationNumber: confirmation,
        status: "ACKNOWLEDGED",
        routingEvent: {
          at: new Date().toISOString(),
          action: "acknowledged",
          detail: `by ${user.userId}`,
        },
      });
      if (!updated) return withCorrelationHeaders(event, notFound("Call record not found"));
      await auditRepo.create({
        eventId: makeId("audit"),
        agencyId,
        actorId: user.userId,
        type: AUDIT_EVENT_TYPES.CALL_ASSIST_ACKNOWLEDGED,
        details: { confirmationNumber: confirmation },
        createdAt: new Date().toISOString(),
        resourceType: "call_assist_session",
        resourceId: updated.sessionId,
      });
      // Phase 1 — send proactive SMS if tenant has threeOneOneStatusSmsEnabled (non-blocking)
      if (updated.notifyPhone) {
        void callAssistStore.getConfig(agencyId).then((tenantConfig) => {
          if (tenantConfig) {
            return sendStatusTransitionSms({
              agencyId,
              sessionId: updated.sessionId,
              confirmationNumber: confirmation,
              newStatus: "ACKNOWLEDGED",
              notifyPhone: updated.notifyPhone,
              department: updated.department,
              config: tenantConfig,
            });
          }
        }).catch(() => undefined);
      }
      return withCorrelationHeaders(event, ok({ record: updated }));
    }

    // -------------------------------------------------------------------------
    // Phase 1 — Lifecycle endpoints
    // -------------------------------------------------------------------------

    // GET /call-records/{confirmation}/history — status history for a case
    if (method === "GET" && parts[0] === "call-records" && parts[2] === "history" && parts[1]) {
      requirePerm(user, "call_assist.session.view");
      const confirmation = decodeURIComponent(parts[1]);
      const history = await callAssistStore.getCaseHistory(agencyId, confirmation);
      return withCorrelationHeaders(event, ok({ confirmationNumber: confirmation, history }));
    }

    // POST /call-records/{confirmation}/request-human — flag for human follow-up
    if (method === "POST" && parts[0] === "call-records" && parts[2] === "request-human" && parts[1]) {
      requirePerm(user, "call_assist.session.view");
      const confirmation = decodeURIComponent(parts[1]);
      const updated = await callAssistStore.requestHumanFollowUp({
        agencyId,
        confirmationNumber: confirmation,
        note: `Flagged by staff: ${user.userId}`,
        updatedBy: `STAFF_${user.userId}`,
      });
      if (!updated) return withCorrelationHeaders(event, notFound("Call record not found"));
      return withCorrelationHeaders(event, ok({ record: updated }));
    }

    // POST /call-records/{confirmation}/subscribe-updates — citizen SMS opt-in (staff-initiated)
    if (method === "POST" && parts[0] === "call-records" && parts[2] === "subscribe-updates" && parts[1]) {
      requirePerm(user, "call_assist.session.view");
      const confirmation = decodeURIComponent(parts[1]);
      const phone = (body as { notifyPhone?: string })?.notifyPhone?.trim();
      if (!phone) return withCorrelationHeaders(event, badRequest("notifyPhone is required"));
      const updated = await callAssistStore.subscribeCaseUpdates({ agencyId, confirmationNumber: confirmation, notifyPhone: phone });
      if (!updated) return withCorrelationHeaders(event, notFound("Call record not found"));
      return withCorrelationHeaders(event, ok({ record: updated }));
    }

    if (method === "GET" && parts[0] === "analytics" && parts.length === 1) {
      requirePerm(user, "call_assist.analytics.view");
      const open = await callAssistStore.listSessions(agencyId, true, 200);
      const surveys = await callAssistStore.listSurveys(agencyId, 200);
      const avg =
        surveys.length === 0 ? null : surveys.reduce((sum, s) => sum + s.score, 0) / surveys.length;
      const emergencyTransfers = open.filter((s) => s.state === "TRANSFERRING_911").length;
      const dashboard = await buildCallAssistAnalyticsDashboard(agencyId, {});
      return withCorrelationHeaders(
        event,
        ok({
          openSessions: open.length,
          emergencyTransfers,
          surveyCount: surveys.length,
          surveyAverage: avg,
          dashboard,
        }),
      );
    }

    const p3 = await handleCallAssistP3(event, { user, agencyId, method, parts, body });
    if (p3) return p3;
    const p2 = await handleCallAssistP2(event, { user, agencyId, method, parts, body });
    if (p2) return p2;

    return withCorrelationHeaders(event, notFound("Unknown route"));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message === "FORBIDDEN") return withCorrelationHeaders(event, forbidden());
    if (error instanceof LexBotQuotaExhaustedError) {
      return withCorrelationHeaders(event, serviceUnavailable(error.message));
    }
    if (message === "SESSION_NOT_FOUND") return withCorrelationHeaders(event, notFound("Session not found"));
    if (message === "PROPOSAL_NOT_FOUND") return withCorrelationHeaders(event, notFound("Proposal not found"));
    if (message === "PROPOSAL_NOT_ACTIONABLE") return withCorrelationHeaders(event, badRequest("Proposal cannot be decided in its current status"));
    if (message === "DEMO_MODE_DISABLED") {
      return withCorrelationHeaders(event, serviceUnavailable("NexCort Connect demo mode is not enabled"));
    }
    if (message === "SCENARIO_NOT_FOUND") return withCorrelationHeaders(event, notFound("Scenario not found"));
    console.error("[call-assist.http]", error);
    return withCorrelationHeaders(event, serverError());
  }
};
