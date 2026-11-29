import { describe, expect, it } from "vitest";
import {
  deriveMobileIncidentCode,
  isMobileIncidentCode,
  parseMobileIncidentCode,
} from "./mobile-incident-code.js";

const CODE_SHAPE = /^MI-[0-9A-HJKMNP-TV-Z]{3}-[0-9A-HJKMNP-TV-Z]{3}$/;

describe("mobile incident code", () => {
  it("is deterministic and visibly different from a normal incident ID", () => {
    const id = "inc_6f0c2f43-48b7-4f0f-9a43-2f1d0b7a9e11";
    const a = deriveMobileIncidentCode(id);
    expect(a).toBe(deriveMobileIncidentCode(id));
    expect(a).toMatch(CODE_SHAPE);
    expect(a.startsWith("inc_")).toBe(false);
    expect(a.length).toBeLessThan(id.length);
  });

  it("pins known vectors so API and apps can never drift apart", () => {
    // The same vectors are asserted by the Android contract test against its own implementation.
    expect(deriveMobileIncidentCode("inc_test-1")).toBe("MI-93F-23J");
    expect(deriveMobileIncidentCode("inc_test-2")).toBe("MI-XB0-324");
    expect(deriveMobileIncidentCode("inc_6f0c2f43-48b7-4f0f-9a43-2f1d0b7a9e11")).toBe("MI-WSQ-73B");
    expect(deriveMobileIncidentCode("inc_00000000-0000-4000-8000-000000000001")).toBe("MI-EWA-KK5");
    expect(deriveMobileIncidentCode("inc_ffffffff-ffff-4fff-bfff-ffffffffffff")).toBe("MI-MCM-8J8");
  });

  it("rarely collides across a realistic agency volume", () => {
    const seen = new Set<string>();
    let collisions = 0;
    for (let i = 0; i < 5000; i += 1) {
      const code = deriveMobileIncidentCode(`inc_${i.toString(16).padStart(8, "0")}-aaaa-bbbb-cccc-dddddddddddd`);
      if (seen.has(code)) collisions += 1;
      seen.add(code);
    }
    // Birthday bound for 5,000 in 2^30 is ~1.2%; allow a couple at most.
    expect(collisions).toBeLessThanOrEqual(2);
  });

  it("parses messy human input to the canonical form", () => {
    const code = deriveMobileIncidentCode("inc_roundtrip");
    expect(parseMobileIncidentCode(code)).toBe(code);
    expect(parseMobileIncidentCode(code.toLowerCase())).toBe(code);
    expect(parseMobileIncidentCode(code.replace(/-/g, " "))).toBe(code);
    expect(parseMobileIncidentCode(code.replace(/-/g, ""))).toBe(code);
    expect(parseMobileIncidentCode("  mi 7k3 q9x ")).toBe("MI-7K3-Q9X");
  });

  it("maps Crockford look-alikes (O→0, I/L→1)", () => {
    expect(parseMobileIncidentCode("MI-OO1-1L0")).toBe("MI-001-110");
  });

  it("rejects raw incident IDs, CAD numbers and malformed codes", () => {
    expect(parseMobileIncidentCode("inc_6f0c2f43-48b7-4f0f-9a43-2f1d0b7a9e11")).toBeNull();
    expect(parseMobileIncidentCode("2026-001234")).toBeNull();
    expect(parseMobileIncidentCode("MI-7K3")).toBeNull();
    expect(parseMobileIncidentCode("MI-7K3-Q9XX")).toBeNull();
    expect(parseMobileIncidentCode("MI-7K3-Q9U")).toBeNull(); // U is not in the alphabet
    expect(parseMobileIncidentCode("")).toBeNull();
    expect(isMobileIncidentCode("MI-7K3-Q9X")).toBe(true);
    expect(isMobileIncidentCode("inc_abc")).toBe(false);
  });
});
