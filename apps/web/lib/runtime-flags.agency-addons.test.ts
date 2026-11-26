import { describe, expect, it, vi } from "vitest";

describe("Agency Add-ons flag", () => {
  it("defaults on when unset and honors explicit disable", async () => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_ENABLE_AGENCY_ADDONS", "");
    let mod = await import("./runtime-flags.js");
    expect(mod.isAgencyAddonsUiEnabled()).toBe(true);
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_ENABLE_AGENCY_ADDONS", "0");
    mod = await import("./runtime-flags.js");
    expect(mod.isAgencyAddonsUiEnabled()).toBe(false);
  }, 15_000);
});
