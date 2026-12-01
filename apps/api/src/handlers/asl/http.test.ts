import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFailClosedAslPolicy, createFailClosedProviderConfig, type UserContext } from "rapid-cortex-shared";

const { currentUser } = vi.hoisted(() => ({
  currentUser: { value: null as UserContext | null },
}));

vi.mock("../../lib/auth.js", () => ({
  ACCOUNT_INACTIVE_MESSAGE: "Account inactive",
  getUserContext: vi.fn(async () => currentUser.value),
  isUserAccountActive: vi.fn(() => true),
}));

vi.mock("../../lib/operationalPasswordGate.js", () => ({
  operationalPasswordBlock: vi.fn(() => null),
}));

vi.mock("../../repositories/auditRepository.js", () => ({
  AuditRepository: class {
    create = vi.fn(async () => undefined);
  },
}));

import { aslStore } from "../../asl/store.js";
import { handler as aslHttpHandler } from "./http.js";
import { handler as aslPublicHandler } from "./public.js";

function ev(
  method: string,
  path: string,
  body?: unknown,
  query?: Record<string, string>,
): APIGatewayProxyEventV2 {
  return {
    version: "2.0",
    routeKey: "$default",
    rawPath: path,
    rawQueryString: "",
    headers: { "content-type": "application/json" },
    queryStringParameters: query,
    requestContext: {
      accountId: "158961537080",
      apiId: "api",
      domainName: "api.rapidcortex.us",
      domainPrefix: "api",
      http: {
        method,
        path,
        protocol: "HTTP/1.1",
        sourceIp: "127.0.0.1",
        userAgent: "vitest",
      },
      requestId: "req-1",
      routeKey: "$default",
      stage: "$default",
      time: "",
      timeEpoch: Date.now(),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    isBase64Encoded: false,
  };
}

describe("ASL HTTP & Public API Lambda handlers", () => {
  beforeEach(async () => {
    await aslStore.putPolicy({
      ...createFailClosedAslPolicy("agency-1"),
      aslEnabled: true,
      automatedAslEnabled: true,
      automatedApprovalStatus: "APPROVED",
      humanVriEnabled: true,
    });
    await aslStore.putProviderConfig({
      ...createFailClosedProviderConfig("agency-1"),
      signSpeakEnabled: true,
      sorensonEnabled: true,
      sorensonMode: "APPROVED_MANUAL_HANDOFF",
      sorensonApprovedHandoffUrl: "https://express.sorenson.com/enterprise/intake",
    });
  });

  it("enforces authentication, tenant isolation, RBAC 403s, and Zod 400s", async () => {
    currentUser.value = null;
    const unauth = (await aslHttpHandler(
      ev("GET", "/api/asl/providers/status"),
      {} as never,
      {} as never,
    )) as APIGatewayProxyStructuredResultV2;
    expect(unauth.statusCode).toBe(401);

    // Cross-tenant attempt by agency-2 dispatcher denied with 403
    currentUser.value = {
      userId: "d2",
      agencyId: "agency-2",
      role: "dispatcher",
      email: "d2@agency-2.example",
    };
    const crossTenant = (await aslHttpHandler(
      ev("GET", "/api/asl/providers/status", undefined, { agencyId: "agency-1" }),
      {} as never,
      {} as never,
    )) as APIGatewayProxyStructuredResultV2;
    expect(crossTenant.statusCode).toBe(403);

    // Read-only analyst cannot create ASL sessions or update policy
    currentUser.value = {
      userId: "an1",
      agencyId: "agency-1",
      role: "analyst",
      email: "an1@agency-1.example",
    };
    const analystCreate = (await aslHttpHandler(
      ev("POST", "/api/asl/sessions", { surface: "psap_cad" }),
      {} as never,
      {} as never,
    )) as APIGatewayProxyStructuredResultV2;
    expect(analystCreate.statusCode).toBe(403);

    // Malformed Zod body returns 400
    currentUser.value = {
      userId: "d1",
      agencyId: "agency-1",
      role: "dispatcher",
      email: "d1@agency-1.example",
    };
    const badZod = (await aslHttpHandler(
      ev("POST", "/v1/asl/sessions", { surface: "not_a_surface" }),
      {} as never,
      {} as never,
    )) as APIGatewayProxyStructuredResultV2;
    expect(badZod.statusCode).toBe(400);
  });

  it("supports /v1/asl and /api/asl endpoints, rcsuperadmin cross-tenant access, and public caller portal", async () => {
    currentUser.value = {
      userId: "rc-1",
      agencyId: "__platform__",
      role: "rcsuperadmin",
      email: "rc@nexcortiq.us",
    };
    const createdRes = (await aslHttpHandler(
      ev("POST", "/v1/asl/sessions", {
        agencyId: "agency-1",
        surface: "ivorie",
        emergencyClassification: "non_emergency",
      }),
      {} as never,
      {} as never,
    )) as APIGatewayProxyStructuredResultV2;
    expect(createdRes.statusCode).toBe(201);
    const createdBody = JSON.parse(createdRes.body ?? "{}") as {
      session: { sessionId: string };
      publicCallerToken: string;
    };
    expect(createdBody.session.sessionId).toBeTruthy();

    // Public caller records consent, fetches scoped session & sends accessible text fallback
    const pubConsent = (await aslPublicHandler(
      ev("POST", `/api/public/asl/sessions/${createdBody.publicCallerToken}`, {
        action: "consent",
        consent: {
          granted: true,
          subjectType: "adult",
          consentMethod: "caller_web",
          disclosedAiGeneratedNotice: true,
          disclosedNoModelTraining: true,
        },
      }),
      {} as never,
      {} as never,
    )) as APIGatewayProxyStructuredResultV2;
    expect(pubConsent.statusCode).toBe(200);

    const pubGet = (await aslPublicHandler(
      ev("GET", `/api/public/asl/sessions/${createdBody.publicCallerToken}`),
      {} as never,
      {} as never,
    )) as APIGatewayProxyStructuredResultV2;
    expect(pubGet.statusCode).toBe(200);

    const pubText = (await aslPublicHandler(
      ev("POST", `/api/public/asl/sessions/${createdBody.publicCallerToken}`, {
        action: "text_message",
        text: "Caller accessible text message",
      }),
      {} as never,
      {} as never,
    )) as APIGatewayProxyStructuredResultV2;
    expect(pubText.statusCode).toBe(200);

    // Invalid Sorenson webhook signature fails closed with 401
    const badWebhook = (await aslPublicHandler(
      ev("POST", "/api/public/asl/webhooks/sorenson", {
        eventId: "evt-unauth-1",
        eventType: "interpreter.connected",
        agencyId: "agency-1",
        sessionId: createdBody.session.sessionId,
        occurredAt: new Date().toISOString(),
      }),
      {} as never,
      {} as never,
    )) as APIGatewayProxyStructuredResultV2;
    expect(badWebhook.statusCode).toBe(401);
  });
});
