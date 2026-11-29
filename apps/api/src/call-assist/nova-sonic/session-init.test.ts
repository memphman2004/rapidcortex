import { describe, expect, it } from "vitest";
import { novaSonicSessionInitDecision } from "./session-init.js";

const event = { Details: { Parameters: { AgencyId: "riverton" }, ContactData: { ContactId: "c-1" } } };

describe("novaSonicSessionInitDecision assistant name", () => {
  it("speaks BellaCort when the agency has not chosen a name", () => {
    const decision = novaSonicSessionInitDecision(event, { novaSonicEnabled: true, agencyName: "Riverton PD" });
    expect(decision.voiceEngine).toBe("NOVA_SONIC");
    expect(decision.systemPrompt).toContain("Your name is BellaCort");
  });

  it("uses the agency's configured assistant name", () => {
    const decision = novaSonicSessionInitDecision(event, {
      novaSonicEnabled: true,
      agencyName: "Riverton PD",
      callAssistGreeting: { assistantName: "Aria" },
    });
    expect(decision.systemPrompt).toContain("Your name is Aria.");
    expect(decision.systemPrompt).not.toContain("BellaCort");
  });

  it("falls back to BellaCort when the stored name is invalid", () => {
    const decision = novaSonicSessionInitDecision(event, {
      novaSonicEnabled: true,
      callAssistGreeting: { assistantName: "Dispatcher Dan" },
    });
    expect(decision.systemPrompt).toContain("Your name is BellaCort");
  });
});
