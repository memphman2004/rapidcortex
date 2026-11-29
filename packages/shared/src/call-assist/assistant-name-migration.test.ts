import { describe, expect, it } from "vitest";
import {
  deepRewriteLegacyAssistantName,
  findLegacyAssistantMentions,
  rewriteLegacyAssistantName,
} from "./assistant-name-migration.js";

describe("rewriteLegacyAssistantName", () => {
  it("rewrites identity phrasing", () => {
    expect(rewriteLegacyAssistantName("Hi, I'm Nexiq, an AI assistant.").text).toBe(
      "Hi, I'm BellaCort, an AI assistant.",
    );
    expect(rewriteLegacyAssistantName("My name is Nexiq.").text).toBe("My name is BellaCort.");
    expect(rewriteLegacyAssistantName("Soy Nexiq, su asistente.").text).toBe("Soy BellaCort, su asistente.");
    expect(rewriteLegacyAssistantName("Sou o Nexiq.").text).toBe("Sou a BellaCort.");
    expect(rewriteLegacyAssistantName('Say "NEX-ik".').text).toBe('Say "BELL-ah-kort".');
  });

  it("does not touch product mentions or identifiers", () => {
    const text = "Powered by Nexiq. See nexiq-signals and NexiqSignalRecord at help@nexiq.example.";
    expect(rewriteLegacyAssistantName(text)).toEqual({ text, changed: false });
  });

  it("is idempotent", () => {
    const once = rewriteLegacyAssistantName("I'm Nexiq.").text;
    expect(rewriteLegacyAssistantName(once)).toEqual({ text: once, changed: false });
  });
});

describe("findLegacyAssistantMentions", () => {
  it("reports bare mentions but not identifiers", () => {
    expect(findLegacyAssistantMentions("Welcome to Nexiq today")).toHaveLength(1);
    expect(findLegacyAssistantMentions("nexiq-signals NexiqSignalRecord")).toHaveLength(0);
  });
});

describe("deepRewriteLegacyAssistantName", () => {
  it("rewrites nested strings, skips identifier keys, and does not mutate input", () => {
    const input = {
      agencyId: "I'm Nexiq",
      disclosureText: "I'm Nexiq, your AI assistant.",
      callAssistGreeting: { localizedGreetings: { "es-US": "Soy Nexiq." } },
      notes: ["Welcome to Nexiq"],
    };
    const frozen = JSON.stringify(input);
    const result = deepRewriteLegacyAssistantName(input);
    expect(JSON.stringify(input)).toBe(frozen);
    expect(result.value.agencyId).toBe("I'm Nexiq");
    expect(result.value.disclosureText).toBe("I'm BellaCort, your AI assistant.");
    expect(result.value.callAssistGreeting.localizedGreetings["es-US"]).toBe("Soy BellaCort.");
    expect(result.changedPaths).toEqual(["disclosureText", "callAssistGreeting.localizedGreetings.es-US"]);
    expect(result.reviewMentions).toEqual([{ path: "notes[0]", snippets: ["Welcome to Nexiq"] }]);
  });
});
