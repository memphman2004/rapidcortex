import { describe, expect, it, vi } from "vitest";

describe("ASL Translation UI flags", () => {
  it("defaults on when unset and honors explicit disable", async () => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_ENABLE_ASL_TRANSLATION", "");
    let mod = await import("./runtime-flags.js");
    expect(mod.isAslTranslationUiEnabled()).toBe(true);

    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_ENABLE_ASL_TRANSLATION", "0");
    mod = await import("./runtime-flags.js");
    expect(mod.isAslTranslationUiEnabled()).toBe(false);
  });
});
