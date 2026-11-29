import { describe, expect, it } from "vitest";
import { NEXIQ_PRODUCT_NAME, nexiqSpokenSsml } from "./product-name.js";
import { ASSISTANT_NAME } from "./nexiq-identity.js";

describe("NexCort Connect product and BellaCort assistant names", () => {
  it("keeps the product name NexCort Connect as plain text", () => {
    expect(NEXIQ_PRODUCT_NAME).toBe("NexCort Connect");
  });

  it("speaks the assistant BellaCort with the BELL-ah-kort IPA and leaves the product untagged", () => {
    expect(ASSISTANT_NAME).toBe("BellaCort");
    const spoken = nexiqSpokenSsml("I'm BellaCort. You've reached NexCort Connect.");
    expect(spoken).toContain('ph="ˈbɛləˌkɔrt"');
    expect(spoken).toContain(">BellaCort</phoneme>");
    expect(spoken).not.toContain(">NexCort Connect</phoneme>");
  });
});
