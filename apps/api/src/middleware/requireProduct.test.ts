/**
 * requireProduct middleware tests (G14)
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import type { UserContext } from "rapid-cortex-shared";

// ── Shared mock state (writable from tests) ───────────────────────────────────

let mockAgencyGet = vi.fn(async () => ({
  agencyId: "agency-test",
  addons: ["cad.readonly", "ai.triage.basic"],
  monetizationPlanId: "command",
}));

let mockAuditCreate = vi.fn(async () => undefined);

// ── Module-level mocks ────────────────────────────────────────────────────────

vi.mock("rapid-cortex-shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("rapid-cortex-shared")>();
  return {
    ...actual,
    hasRapidCortexDashboardAccess: vi.fn(() => true),
    parseEntitlementsClaim: vi.fn(() => new Set<string>()),
    isRcInternalOperator: vi.fn((role: string) =>
      ["rcsuperadmin", "rcadmin", "rcitadmin"].includes(role),
    ),
  };
});

vi.mock("../repositories/agencyRepository.js", () => ({
  AgencyRepository: class {
    get(...args: Parameters<typeof mockAgencyGet>) {
      return mockAgencyGet(...args);
    }
  },
}));

vi.mock("../repositories/auditRepository.js", () => ({
  AuditRepository: class {
    create(...args: Parameters<typeof mockAuditCreate>) {
      return mockAuditCreate(...args);
    }
  },
}));

vi.mock("../lib/auth.js", () => ({
  getVerifiedJwtClaims: vi.fn(async () => ({
    "custom:addons": "cad.readonly,ai.triage.basic",
    "custom:entitlements": "",
  })),
}));

// ── Static imports AFTER mocks ────────────────────────────────────────────────

import * as shared from "rapid-cortex-shared";
import * as authLib from "../lib/auth.js";
import {
  requireProduct,
  requireCore,
  requireCad,
  requireRms,
  requireResponder,
} from "./requireProduct.js";

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeEvent(overrides?: Partial<APIGatewayProxyEventV2>): APIGatewayProxyEventV2 {
  return {
    version: "2.0",
    routeKey: "POST /api/incidents",
    rawPath: "/api/incidents",
    rawQueryString: "",
    headers: {},
    requestContext: {
      accountId: "158961537080",
      apiId: "test",
      domainName: "test.execute-api.us-east-1.amazonaws.com",
      domainPrefix: "test",
      http: {
        method: "POST",
        path: "/api/incidents",
        protocol: "HTTP/1.1",
        sourceIp: "1.1.1.1",
        userAgent: "test",
      },
      requestId: "req-1",
      routeKey: "POST /api/incidents",
      stage: "dev",
      time: "01/Jan/2026:00:00:00 +0000",
      timeEpoch: 1735689600000,
    },
    isBase64Encoded: false,
    ...overrides,
  } as APIGatewayProxyEventV2;
}

function makeUser(overrides?: Partial<UserContext>): UserContext {
  return {
    userId: "user-123",
    agencyId: "agency-test",
    role: "dispatcher",
    email: "dispatcher@test.agency",
    isAccountActive: true,
    ...overrides,
  } as UserContext;
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("requireProduct", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    // Reset shared mock functions to passing defaults
    vi.mocked(shared.hasRapidCortexDashboardAccess).mockReturnValue(true);
    vi.mocked(shared.isRcInternalOperator).mockImplementation((role: string) =>
      ["rcsuperadmin", "rcadmin", "rcitadmin"].includes(role),
    );
    vi.mocked(shared.parseEntitlementsClaim).mockReturnValue(new Set<string>());
    vi.mocked(authLib.getVerifiedJwtClaims).mockResolvedValue({
      "custom:addons": "cad.readonly,ai.triage.basic",
      "custom:entitlements": "",
    } as Record<string, string>);

    // Reset per-test agency mock state
    mockAgencyGet = vi.fn(async () => ({
      agencyId: "agency-test",
      addons: ["cad.readonly", "ai.triage.basic"],
      monetizationPlanId: "command",
    }));
    mockAuditCreate = vi.fn(async () => undefined);
  });

  it("returns null (allow) when agency has the required CAD addon in JWT", async () => {
    const result = await requireCad(makeEvent(), makeUser());
    expect(result).toBeNull();
  });

  it("returns 403 when NEXCORT_CORE check fails (no active subscription)", async () => {
    vi.mocked(shared.hasRapidCortexDashboardAccess).mockReturnValue(false);
    // No JWT addons so DDB lookup runs but still check CORE first
    vi.mocked(authLib.getVerifiedJwtClaims).mockResolvedValue({
      "custom:addons": "",
      "custom:entitlements": "",
    } as Record<string, string>);
    mockAgencyGet = vi.fn(async () => ({
      agencyId: "agency-test",
      addons: [],
      monetizationPlanId: "basic",
    }));

    const result = await requireCore(makeEvent(), makeUser());
    expect(result).not.toBeNull();
    expect(result!.statusCode).toBe(403);
    const body = JSON.parse((result as { body: string }).body);
    expect(body.code).toBe("PRODUCT_NOT_LICENSED");
    expect(body.missing).toContain("NEXCORT_CORE");
  });

  it("returns 403 when agency lacks CAD addon in both JWT and DDB", async () => {
    vi.mocked(authLib.getVerifiedJwtClaims).mockResolvedValue({
      "custom:addons": "ai.triage.basic", // no cad.* addon
      "custom:entitlements": "",
    } as Record<string, string>);
    mockAgencyGet = vi.fn(async () => ({
      agencyId: "agency-test",
      addons: ["ai.triage.basic"], // still no cad.*
      monetizationPlanId: "command",
    }));

    const result = await requireCad(makeEvent(), makeUser());
    expect(result).not.toBeNull();
    expect(result!.statusCode).toBe(403);
    const body = JSON.parse((result as { body: string }).body);
    expect(body.missing).toContain("NEXCORT_CAD");
  });

  it("returns 503 when DynamoDB is unavailable — billing hard gate never fails open", async () => {
    vi.mocked(authLib.getVerifiedJwtClaims).mockResolvedValue({
      "custom:addons": "", // no JWT addon → triggers DDB lookup
      "custom:entitlements": "",
    } as Record<string, string>);
    mockAgencyGet = vi.fn(async () => {
      throw new Error("DynamoDB ProvisionedThroughputExceededException");
    });

    // Use a unique agencyId to force a cache miss (module-level cache is 60s TTL).
    const result = await requireCad(makeEvent(), makeUser({ agencyId: "agency-ddb-fail-unique" }));
    expect(result).not.toBeNull();
    expect(result!.statusCode).toBe(503);
    const body = JSON.parse((result as { body: string }).body);
    expect(body.code).toBe("ENTITLEMENT_LOOKUP_FAILED");
  });

  it("bypasses all gates for RC internal operators (rcsuperadmin)", async () => {
    vi.mocked(shared.hasRapidCortexDashboardAccess).mockReturnValue(false);
    // Even with everything failing, RC operator must pass
    const result = await requireProduct(
      "NEXCORT_CORE",
      "NEXCORT_CAD",
      "NEXCORT_RMS",
    )(makeEvent(), makeUser({ role: "rcsuperadmin" }));

    expect(result).toBeNull();
  });

  it("returns null when agency has records_management entitlement (RMS check)", async () => {
    vi.mocked(authLib.getVerifiedJwtClaims).mockResolvedValue({
      "custom:addons": "",
      "custom:entitlements": "records_management,dashboard_access",
    } as Record<string, string>);
    vi.mocked(shared.parseEntitlementsClaim).mockReturnValue(
      new Set(["records_management", "dashboard_access"]),
    );

    const result = await requireRms(makeEvent(), makeUser());
    expect(result).toBeNull();
  });

  it("returns null for Responder when responder_access entitlement is set in JWT", async () => {
    vi.mocked(authLib.getVerifiedJwtClaims).mockResolvedValue({
      "custom:addons": "",
      "custom:entitlements": "responder_access",
    } as Record<string, string>);
    vi.mocked(shared.parseEntitlementsClaim).mockReturnValue(
      new Set(["responder_access"]),
    );

    const result = await requireResponder(makeEvent(), makeUser());
    expect(result).toBeNull();
  });
});
