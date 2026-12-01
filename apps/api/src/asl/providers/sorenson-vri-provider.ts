import crypto from "crypto";
import {
  DEFAULT_ACCESSIBILITY_ALTERNATIVES,
  type AslHumanVriCapabilities,
  type AslInterpreterAssignment,
  type AslNormalizedError,
  type AslSorensonWebhookInput,
  type AslTenantPolicy,
  type AslTenantProviderConfig,
  type RequestInterpreterInput,
} from "rapid-cortex-shared";
import { env } from "../../lib/env.js";
import { makeId } from "../../lib/ids.js";
import { resolvePlainOrSecretArn } from "../../lib/runtimeSecrets.js";
import type {
  HumanVriInterpretationProvider,
  HumanVriProviderStatus,
} from "./interfaces.js";

export class SorensonVriError extends Error {
  constructor(public readonly normalized: AslNormalizedError) {
    super(normalized.message);
    this.name = "SorensonVriError";
  }
}

function validateApprovedSorensonUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  const trimmed = url.trim();
  if (/^https:\/\/([a-z0-9-]+\.)*sorenson\.com(\/|$)/i.test(trimmed)) {
    return trimmed;
  }
  return undefined;
}

/**
 * Sorenson Qualified Human VRI Provider.
 *
 * CRITICAL GOVERNANCE & VERIFICATION BOUNDARY:
 * Public Sorenson Express / VRI web pages do NOT publish developer API endpoints,
 * OAuth flows, webhook schemas, or SDK session contracts.
 * Do NOT fabricate Sorenson API endpoints or claim live interpreter connection without vendor proof.
 *
 * Integration modes:
 * 1. NOT_CONFIGURED
 * 2. APPROVED_MANUAL_HANDOFF (uses only admin-configured official sorenson.com links; no PII auto-transmission)
 * 3. EMBEDDED_API (strictly gated until docs, Secrets Manager credentials, and contract tests are verified)
 */
export class SorensonVriProvider implements HumanVriInterpretationProvider {
  readonly providerId = "sorenson" as const;
  readonly displayName = "Sorenson Qualified Human VRI";
  readonly capabilities: AslHumanVriCapabilities = {
    onDemandInterpreters: true,
    liveVideoRemoteInterpreting: true,
    threePartyVideo: true,
    interpreterInvitations: true,
    sessionEscalation: true,
    specializedInterpreting: true,
    agencyOwnedContracts: true,
  };

  async checkConfiguration(
    policy: AslTenantPolicy,
    config: AslTenantProviderConfig,
  ): Promise<HumanVriProviderStatus> {
    const mode = config.sorensonMode;
    const notes: string[] = [];
    let configured = false;
    let credentialsSource: "secrets_manager" | "mock" | "unconfigured" = "unconfigured";
    let blocker: string | undefined;

    if (mode === "NOT_CONFIGURED") {
      blocker =
        "BLOCKED_BY_VENDOR: Sorenson enterprise VRI onboarding and API technical documentation have not been received.";
      notes.push("Mode is NOT_CONFIGURED. Active caller sessions preserve accessible text and manual alternatives.");
    } else if (mode === "APPROVED_MANUAL_HANDOFF") {
      const validUrl = validateApprovedSorensonUrl(config.sorensonApprovedHandoffUrl);
      configured = Boolean(validUrl && policy.humanVriEnabled);
      notes.push(
        validUrl
          ? "Approved manual handoff link configured (no automatic caller video/PII transmission)."
          : "Missing valid https://*.sorenson.com handoff URL.",
      );
      if (!validUrl) {
        blocker = "Approved manual handoff URL missing or invalid.";
      }
    } else if (mode === "EMBEDDED_API") {
      const hasSecret = Boolean(config.sorensonSecretArn || env.sorensonSecretArn);
      credentialsSource = hasSecret ? "secrets_manager" : "unconfigured";
      configured =
        Boolean(policy.humanVriEnabled) &&
        hasSecret &&
        config.sorensonDocsApproved &&
        config.sorensonContractTestsPassed;
      if (!configured) {
        blocker =
          "BLOCKED_BY_VENDOR: EMBEDDED_API requires vendor-approved Sorenson API documentation, Secrets Manager credentials, and passing contract tests.";
      }
      notes.push(
        `Docs approved: ${config.sorensonDocsApproved}`,
        `Contract tests passed: ${config.sorensonContractTestsPassed}`,
        `Secret ARN configured: ${hasSecret}`,
      );
    }

    return {
      providerId: this.providerId,
      displayName: this.displayName,
      configured,
      mode,
      credentialsSource,
      capabilities: this.capabilities,
      readinessNotes: notes,
      blocker,
    };
  }

  async requestInterpreter(params: {
    agencyId: string;
    sessionId: string;
    requestedByUserId: string;
    policy: AslTenantPolicy;
    config: AslTenantProviderConfig;
    input: RequestInterpreterInput;
  }): Promise<AslInterpreterAssignment> {
    const now = new Date().toISOString();
    const requestId = makeId("vri");
    const mode = params.config.sorensonMode;

    if (mode === "NOT_CONFIGURED") {
      return {
        requestId,
        provider: "sorenson",
        mode,
        connectionState: "UNAVAILABLE",
        urgency: params.input.urgency,
        specializedDomain: params.input.specializedDomain,
        contractId: params.input.contractId ?? params.policy.sorensonContractId,
        preserveOriginalSession: params.input.preserveOriginalSession,
        authorizeDataTransmission: false,
        requestedByUserId: params.requestedByUserId,
        requestedAt: now,
        fallbackAlternativesShown: [...DEFAULT_ACCESSIBILITY_ALTERNATIVES],
        isMock: false,
      };
    }

    if (mode === "APPROVED_MANUAL_HANDOFF") {
      const url = validateApprovedSorensonUrl(params.config.sorensonApprovedHandoffUrl);
      if (!url) {
        throw new SorensonVriError({
          code: "VENDOR_NOT_CONFIGURED",
          message: "Sorenson approved manual handoff URL is not configured.",
          statusCode: 503,
          provider: "sorenson",
          retryable: false,
          accessibilityAlternatives: [...DEFAULT_ACCESSIBILITY_ALTERNATIVES],
        });
      }
      // Never auto-transmit caller video, transcripts, or incident PII in manual handoff mode.
      return {
        requestId,
        provider: "sorenson",
        mode,
        connectionState: "MANUAL_HANDOFF_READY",
        urgency: params.input.urgency,
        specializedDomain: params.input.specializedDomain,
        contractId: params.input.contractId ?? params.policy.sorensonContractId,
        preserveOriginalSession: params.input.preserveOriginalSession,
        authorizeDataTransmission: false,
        manualHandoffUrl: url,
        requestedByUserId: params.requestedByUserId,
        requestedAt: now,
        fallbackAlternativesShown: [...DEFAULT_ACCESSIBILITY_ALTERNATIVES],
        isMock: false,
      };
    }

    // EMBEDDED_API — fail closed unless vendor docs, Secrets Manager credentials, and contract tests are verified.
    if (
      !params.config.sorensonDocsApproved ||
      !params.config.sorensonContractTestsPassed ||
      !(params.config.sorensonSecretArn || env.sorensonSecretArn)
    ) {
      throw new SorensonVriError({
        code: "BLOCKED_BY_VENDOR",
        message:
          "Sorenson EMBEDDED_API cannot execute until official enterprise VRI API docs, Secrets Manager credentials, and contract tests are verified.",
        statusCode: 503,
        provider: "sorenson",
        retryable: false,
        accessibilityAlternatives: [...DEFAULT_ACCESSIBILITY_ALTERNATIVES],
      });
    }

    if (!params.input.authorizeDataTransmission) {
      throw new SorensonVriError({
        code: "CONSENT_REQUIRED",
        message:
          "Explicit authorization is required before transmitting session metadata or video to Sorenson VRI.",
        statusCode: 403,
        provider: "sorenson",
        retryable: false,
      });
    }

    // Placeholder boundary until official Sorenson REST/SDK payload schema is received.
    throw new SorensonVriError({
      code: "BLOCKED_BY_VENDOR",
      message:
        "Sorenson EMBEDDED_API transport adapter awaits vendor-supplied endpoint specifications; use APPROVED_MANUAL_HANDOFF or test mock harness.",
      statusCode: 501,
      provider: "sorenson",
      retryable: false,
      accessibilityAlternatives: [...DEFAULT_ACCESSIBILITY_ALTERNATIVES],
    });
  }

  async retrieveSessionStatus(params: {
    agencyId: string;
    sessionId: string;
    assignment: AslInterpreterAssignment;
    config: AslTenantProviderConfig;
  }): Promise<AslInterpreterAssignment> {
    return params.assignment;
  }

  async connectInterpreter(params: {
    agencyId: string;
    sessionId: string;
    assignment: AslInterpreterAssignment;
    config: AslTenantProviderConfig;
  }): Promise<AslInterpreterAssignment> {
    if (params.config.sorensonMode === "APPROVED_MANUAL_HANDOFF") {
      // Manual handoff must NOT claim live embedded interpreter connection unless confirmed externally.
      return {
        ...params.assignment,
        connectionState: "MANUAL_HANDOFF_READY",
      };
    }
    throw new SorensonVriError({
      code: "BLOCKED_BY_VENDOR",
      message: "Live embedded interpreter connect requires verified Sorenson API specifications.",
      statusCode: 501,
      provider: "sorenson",
      retryable: false,
    });
  }

  async cancelInterpreterRequest(params: {
    agencyId: string;
    sessionId: string;
    assignment: AslInterpreterAssignment;
    reason?: string;
    config: AslTenantProviderConfig;
  }): Promise<AslInterpreterAssignment> {
    return {
      ...params.assignment,
      connectionState: "CANCELLED",
      cancellationReason: params.reason ?? "Cancelled by authorized operator",
      endedAt: new Date().toISOString(),
    };
  }

  async endInterpretationSession(params: {
    agencyId: string;
    sessionId: string;
    assignment: AslInterpreterAssignment;
    reason?: string;
    config: AslTenantProviderConfig;
  }): Promise<AslInterpreterAssignment> {
    return {
      ...params.assignment,
      connectionState: "ENDED",
      cancellationReason: params.reason,
      endedAt: new Date().toISOString(),
    };
  }

  async processAuthenticatedEvent(params: {
    rawBody: string;
    signatureHeader?: string;
    timestampHeader?: string;
    config: AslTenantProviderConfig;
    parsedEvent: AslSorensonWebhookInput;
  }): Promise<{ verified: boolean; reason?: string; event: AslSorensonWebhookInput }> {
    const arn = params.config.sorensonWebhookSecretArn || env.sorensonWebhookSecretArn;
    const secret = arn
      ? await resolvePlainOrSecretArn(undefined, arn, { preferredField: "webhookSecret" })
      : env.aslMock || process.env.NODE_ENV === "test"
        ? "mock-sorenson-webhook-secret"
        : "";

    if (!secret) {
      return {
        verified: false,
        reason: "Sorenson webhook signing secret is not configured.",
        event: params.parsedEvent,
      };
    }
    const ts = Number(params.timestampHeader ?? "0");
    if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > 5 * 60_000) {
      return {
        verified: false,
        reason: "Webhook timestamp missing or outside 5-minute replay tolerance.",
        event: params.parsedEvent,
      };
    }
    const sig = (params.signatureHeader ?? "").replace(/^sha256=/i, "").trim().toLowerCase();
    const expected = crypto
      .createHmac("sha256", secret)
      .update(`${params.timestampHeader}.${params.rawBody}`)
      .digest("hex");

    const sigBuf = Buffer.from(sig, "utf8");
    const expBuf = Buffer.from(expected, "utf8");
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return {
        verified: false,
        reason: "Invalid HMAC signature.",
        event: params.parsedEvent,
      };
    }

    return { verified: true, event: params.parsedEvent };
  }

  async retrieveAuthorizedUsage(params: {
    agencyId: string;
    period: string;
    config: AslTenantProviderConfig;
  }) {
    return {
      available: false,
      reconciledMinutes: null,
      reconciledChargeUsd: null,
      note: "Sorenson usage reconciliation endpoint awaits enterprise VRI API onboarding.",
    };
  }
}

/**
 * Explicitly isolated test/non-prod mock for Sorenson VRI lifecycle verification.
 * NEVER registered or available as a live production interpretation provider.
 */
export class MockSorensonVriProvider extends SorensonVriProvider {
  override async checkConfiguration(policy: AslTenantPolicy, config: AslTenantProviderConfig) {
    return {
      providerId: this.providerId,
      displayName: "Sorenson Qualified Human VRI (TEST MOCK ONLY)",
      configured: policy.humanVriEnabled,
      mode: config.sorensonMode,
      credentialsSource: "mock" as const,
      capabilities: this.capabilities,
      readinessNotes: [
        "MOCK PROVIDER ACTIVE — test/simulation ONLY. Not a live human interpreter connection.",
      ],
      blocker: "Live Sorenson enterprise API awaits vendor onboarding.",
    };
  }

  override async requestInterpreter(params: {
    agencyId: string;
    sessionId: string;
    requestedByUserId: string;
    policy: AslTenantPolicy;
    config: AslTenantProviderConfig;
    input: RequestInterpreterInput;
  }): Promise<AslInterpreterAssignment> {
    if (env.deploymentStage === "prod") {
      throw new SorensonVriError({
        code: "BLOCKED_BY_VENDOR",
        message: "Mock Sorenson VRI provider is prohibited in production.",
        statusCode: 403,
        provider: "sorenson",
        retryable: false,
      });
    }
    return {
      requestId: makeId("vrimock"),
      provider: "sorenson",
      mode: params.config.sorensonMode,
      connectionState: "AWAITING_ACCEPTANCE",
      urgency: params.input.urgency,
      specializedDomain: params.input.specializedDomain,
      contractId: params.input.contractId ?? params.policy.sorensonContractId,
      preserveOriginalSession: params.input.preserveOriginalSession,
      authorizeDataTransmission: params.input.authorizeDataTransmission,
      vendorSessionRef: makeId("sor"),
      manualHandoffUrl:
        validateApprovedSorensonUrl(params.config.sorensonApprovedHandoffUrl) ??
        "https://sorenson.com/enterprise/sorenson-express/",
      requestedByUserId: params.requestedByUserId,
      requestedAt: new Date().toISOString(),
      fallbackAlternativesShown: [...DEFAULT_ACCESSIBILITY_ALTERNATIVES],
      isMock: true,
    };
  }

  override async connectInterpreter(params: {
    agencyId: string;
    sessionId: string;
    assignment: AslInterpreterAssignment;
    config: AslTenantProviderConfig;
  }): Promise<AslInterpreterAssignment> {
    return {
      ...params.assignment,
      connectionState: "CONNECTED",
      interpreterDisplayName: "Mock RID-Certified Interpreter #104 (SIMULATED)",
      connectedAt: new Date().toISOString(),
      isMock: true,
    };
  }
}
