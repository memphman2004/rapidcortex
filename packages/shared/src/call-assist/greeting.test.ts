import { describe, expect, it } from "vitest";
import {
  appendVoiceSmsChannelTip,
  buildEscalationAnnouncement,
  buildGreeting,
  checkEscalation,
  DEFAULT_GREETING_CONFIG,
  fallbackGreetingForLocale,
  formatE164AsUsNational,
  greetingActivationBlockedReason,
  isCallAssistGreetingReady,
  mergeGreetingConfig,
  normalizeGreetingLocale,
  resolveGreetingConfig,
} from "./greeting.js";

const springfield = {
  ...DEFAULT_GREETING_CONFIG,
  cityName: "City of Springfield",
  agencyName: "Springfield Police Department",
  greetingPreviewConfirmed: true,
};

describe("NexCort Connect greeting builders", () => {
  it("formats SMS DID for the voice welcome tip", () => {
    expect(formatE164AsUsNational("+18165550199")).toBe("(816) 555-0199");
    expect(appendVoiceSmsChannelTip("Stay on the line.", "+18165550199")).toBe(
      "Stay on the line. You can also text us at (816) 555-0199.",
    );
  });

  it("interpolates stay-on-the-line English and Spanish templates", () => {
    const en = buildGreeting(springfield, "en-US");
    expect(en).toContain("City of Springfield");
    expect(en).toContain("dial 9-1-1");
    expect(en).toMatch(/How can I help you today\?/);
    expect(en.match(/How can I help you today\?/g)?.length).toBe(1);
    expect(en).toMatch(
      /^Thank you for calling\. I'm BellaCort, an AI assistant\. This is the .+ for City of Springfield\./,
    );
    expect(en).not.toMatch(/I'll help determine|If you're unsure/i);
    expect(en).not.toMatch(/Kansas City|KCPD/i);

    const es = buildGreeting(springfield, "es_US");
    expect(es).toContain("City of Springfield");
    expect(es).toContain("9-1-1");
    expect(es).toMatch(/¿En qué puedo ayudarle hoy\?/);
  });

  it("uses hang_up phrasing when the agency requires it", () => {
    const text = buildGreeting({ ...springfield, mode: "hang_up" }, "en-US");
    expect(text).toContain("please hang up and dial 9-1-1");
  });

  it("interpolates custom text and locale overrides first", () => {
    const custom = buildGreeting(
      {
        ...springfield,
        mode: "custom",
        customGreetingText: "This is {agencyName} in {cityName}.",
      },
      "en-US",
    );
    expect(custom.startsWith("Thank you for calling. I'm BellaCort, an AI assistant.")).toBe(true);
    expect(custom).toContain("This is Springfield Police Department in City of Springfield.");

    const localized = buildGreeting(
      {
        ...springfield,
        localizedGreetings: { "es-US": "Línea de {cityName}." },
      },
      "es-US",
    );
    expect(localized.startsWith("Thank you for calling. I'm BellaCort, an AI assistant.")).toBe(true);
    expect(localized).toContain("Línea de City of Springfield.");
  });

  it("blocks activation when city or agency is empty", () => {
    expect(isCallAssistGreetingReady(DEFAULT_GREETING_CONFIG)).toBe(false);
    expect(greetingActivationBlockedReason(DEFAULT_GREETING_CONFIG)).toMatch(/City name/);
    expect(isCallAssistGreetingReady(springfield)).toBe(true);
    expect(greetingActivationBlockedReason({ ...springfield, greetingPreviewConfirmed: false })).toMatch(
      /preview and confirm/,
    );
  });

  it("silent_transfer speaks nothing; other modes return announcements", () => {
    expect(buildEscalationAnnouncement({ ...springfield, escalationMode: "silent_transfer" })).toBe("");
    expect(buildEscalationAnnouncement({ ...springfield, speakEscalationAnnouncement: false })).toBe("");
    expect(buildEscalationAnnouncement(springfield, "en-US")).toContain("connecting you with an emergency dispatcher");
    expect(buildEscalationAnnouncement(springfield, "es-US")).toContain("despachador");
  });

  it("checkEscalation never suppresses a weapons utterance", () => {
    const silent = checkEscalation("he has a gun", { ...springfield, escalationMode: "silent_transfer" });
    expect(silent.escalate).toBe(true);
    expect(silent.announcement).toBe("");
    expect(silent.action).toBe("silent_transfer");

    const announce = checkEscalation("this is an emergency", springfield);
    expect(announce.escalate).toBe(true);
    expect(announce.announcement.length).toBeGreaterThan(10);

    expect(checkEscalation("loud music next door", springfield).escalate).toBe(false);
  });

  it("resets preview confirmation when identity fields change", () => {
    const next = mergeGreetingConfig(springfield, { cityName: "City of Oakridge" });
    expect(next.greetingPreviewConfirmed).toBe(false);
    expect(next.localizedGreetings?.["es-US"]).toContain("City of Oakridge");
  });

  it("resolves city from tenantCity when greeting config is missing", () => {
    const resolved = resolveGreetingConfig({
      tenantCity: "Fulton",
      agencyName: "Fulton County Police",
    });
    expect(resolved.cityName).toBe("Fulton");
    expect(resolved.agencyName).toBe("Fulton County Police");
    expect(resolved.mode).toBe("stay_on_line");
  });

  it("normalizes Lex locale ids", () => {
    expect(normalizeGreetingLocale("en_US")).toBe("en-US");
    expect(normalizeGreetingLocale("es_US")).toBe("es-US");
    expect(normalizeGreetingLocale("zh_CN")).toBe("zh-CN");
    expect(normalizeGreetingLocale("zh_HK")).toBe("zh-HK");
    expect(normalizeGreetingLocale("tl_PH")).toBe("tl-PH");
    expect(normalizeGreetingLocale("vi_VN")).toBe("vi-VN");
    expect(normalizeGreetingLocale("ar_AE")).toBe("ar-AE");
  });

  it("speaks Mandarin, Tagalog, Vietnamese, and Arabic stay-on-the-line greetings", () => {
    expect(buildGreeting(springfield, "zh_CN")).toContain("非紧急");
    expect(buildGreeting(springfield, "zh_HK")).toContain("非緊急");
    expect(buildGreeting(springfield, "tl_PH")).toContain("non-emergency");
    expect(buildGreeting(springfield, "vi_VN")).toContain("không khẩn cấp");
    expect(buildGreeting(springfield, "ar_AE")).toContain("غير الطارئة");
  });

  it("falls back to localized generic greetings when the tenant is not configured", () => {
    expect(fallbackGreetingForLocale("zh-CN")).toContain("非紧急");
    expect(fallbackGreetingForLocale("ar_AE")).toContain("غير الطارئة");
    expect(fallbackGreetingForLocale("vi-VN")).toContain("không khẩn cấp");
  });
});
