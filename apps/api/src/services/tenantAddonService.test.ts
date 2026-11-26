import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TenantEntitlements } from "rapid-cortex-shared";

const resolveForRead = vi.fn();
const getOrSeed = vi.fn();
const putConditional = vi.fn();
const applyAddonChange = vi.fn();
const getCurrentOpenInvoice = vi.fn();
const auditAppend = vi.fn();
const listForAgency = vi.fn();
const agencyGet = vi.fn();

vi.mock("../repositories/tenantEntitlementsRepository.js", () => ({
  TenantEntitlementsRepository: class {
    resolveForRead(...args: unknown[]) {
      return resolveForRead(...args);
    }
    getOrSeed(...args: unknown[]) {
      return getOrSeed(...args);
    }
    putConditional(...args: unknown[]) {
      return putConditional(...args);
    }
  },
}));

vi.mock("../billing/addon-invoice-service.js", () => ({
  AddonInvoiceService: class {
    applyAddonChange(...args: unknown[]) {
      return applyAddonChange(...args);
    }
    getCurrentOpenInvoice(...args: unknown[]) {
      return getCurrentOpenInvoice(...args);
    }
  },
}));

vi.mock("../repositories/billingAuditRepository.js", () => ({
  BillingAuditRepository: class {
    append(...args: unknown[]) {
      return auditAppend(...args);
    }
    listForAgency(...args: unknown[]) {
      return listForAgency(...args);
    }
  },
}));

vi.mock("../repositories/agencyRepository.js", () => ({
  AgencyRepository: class {
    get(...args: unknown[]) {
      return agencyGet(...args);
    }
  },
}));

// Real rapid-cortex-security matrix is used on purpose: these tests exercise the
// actual billing.addons / billing.usage_view / audit.view grants per role.
import { TenantAddonService } from "./tenantAddonService.js";

const service = new TenantAddonService();

function actor(role: string, agencyId?: string) {
  return {
    userId: `u-${role}`,
    email: `${role}@example.com`,
    role,
    agencyId,
  } as never;
}

function entitlements(tenantId: string): TenantEntitlements {
  return {
    tenantId,
    plan: "command",
    addons: {} as TenantEntitlements["addons"],
    lastModifiedAt: "2026-01-01T00:00:00.000Z",
    lastModifiedBy: "seed",
    schemaVersion: 1,
  };
}

const PATCH_BODY = { addonKey: "ai.triage.basic", enabled: true } as never;

beforeEach(() => {
  vi.clearAllMocks();
  agencyGet.mockResolvedValue(null);
  getOrSeed.mockImplementation((tenantId: string) => Promise.resolve(entitlements(tenantId)));
  resolveForRead.mockImplementation((tenantId: string) => Promise.resolve(entitlements(tenantId)));
  putConditional.mockResolvedValue(undefined);
  applyAddonChange.mockResolvedValue({ delta: { deltaMonthlyAmountCents: 0 } });
  getCurrentOpenInvoice.mockResolvedValue(null);
  auditAppend.mockResolvedValue(undefined);
  listForAgency.mockResolvedValue([]);
});

describe("patchAddon tenancy scoping", () => {
  it("agencyadmin can toggle an add-on for their own agency", async () => {
    const result = await service.patchAddon("mem-001", actor("agencyadmin", "mem-001"), PATCH_BODY, "api");
    expect(result.entitlements.tenantId).toBe("mem-001");
    expect(putConditional).toHaveBeenCalledOnce();
    expect(auditAppend).toHaveBeenCalledOnce();
  });

  it("agencyadmin is rejected for another tenant before any data access", async () => {
    await expect(
      service.patchAddon("shl-001", actor("agencyadmin", "mem-001"), PATCH_BODY, "api"),
    ).rejects.toMatchObject({ message: "FORBIDDEN" });
    expect(getOrSeed).not.toHaveBeenCalled();
    expect(putConditional).not.toHaveBeenCalled();
  });

  it("agencyit can toggle for their own agency but not another tenant", async () => {
    await expect(
      service.patchAddon("mem-001", actor("agencyit", "mem-001"), PATCH_BODY, "api"),
    ).resolves.toBeDefined();
    await expect(
      service.patchAddon("mem-003", actor("agencyit", "mem-001"), PATCH_BODY, "api"),
    ).rejects.toMatchObject({ message: "FORBIDDEN" });
  });

  it("agency roles with no agencyId claim are rejected", async () => {
    await expect(
      service.patchAddon("mem-001", actor("agencyadmin", undefined), PATCH_BODY, "api"),
    ).rejects.toMatchObject({ message: "FORBIDDEN" });
    await expect(
      service.patchAddon("mem-001", actor("agencyit", ""), PATCH_BODY, "api"),
    ).rejects.toMatchObject({ message: "FORBIDDEN" });
  });

  it("RC platform roles can toggle any tenant", async () => {
    for (const role of ["rcsuperadmin", "rcadmin"]) {
      await expect(
        service.patchAddon("mem-003", actor(role, undefined), PATCH_BODY, "api"),
      ).resolves.toBeDefined();
    }
  });

  it("dispatcher is rejected (no billing.addons grant)", async () => {
    await expect(
      service.patchAddon("mem-001", actor("dispatcher", "mem-001"), PATCH_BODY, "api"),
    ).rejects.toMatchObject({ message: "FORBIDDEN" });
  });
});

describe("read scoping (entitlements, audit, invoice)", () => {
  it("agencyadmin can read their own tenant but not others", async () => {
    await expect(
      service.getEntitlementsAdmin("mem-001", actor("agencyadmin", "mem-001")),
    ).resolves.toBeDefined();
    await expect(
      service.getEntitlementsAdmin("shl-001", actor("agencyadmin", "mem-001")),
    ).rejects.toMatchObject({ message: "FORBIDDEN" });
  });

  it("auditor reads via audit.view but stays pinned to their own agency", async () => {
    await expect(
      service.getEntitlementsAdmin("mem-001", actor("auditor", "mem-001")),
    ).resolves.toBeDefined();
    await expect(
      service.getEntitlementsAdmin("shl-001", actor("auditor", "mem-001")),
    ).rejects.toMatchObject({ message: "FORBIDDEN" });
  });

  it("audit list is scoped the same way", async () => {
    await expect(service.listAudit("mem-001", actor("agencyadmin", "mem-001"))).resolves.toEqual([]);
    await expect(service.listAudit("shl-001", actor("agencyadmin", "mem-001"))).rejects.toMatchObject(
      { message: "FORBIDDEN" },
    );
  });

  it("current invoice requires usage view AND tenant scope", async () => {
    await expect(
      service.getCurrentInvoice("mem-001", actor("agencyadmin", "mem-001")),
    ).resolves.toBeNull();
    await expect(
      service.getCurrentInvoice("shl-001", actor("agencyadmin", "mem-001")),
    ).rejects.toMatchObject({ message: "FORBIDDEN" });
    // RC roles keep cross-tenant access (rcadmin holds billing.manage).
    await expect(
      service.getCurrentInvoice("shl-001", actor("rcadmin", undefined)),
    ).resolves.toBeNull();
  });
});
