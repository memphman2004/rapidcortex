import { describe, expect, it } from "vitest";
import { NEXCORTIQ_CONVERSATIONAL_QA_TAG, resolveConnectStartLocale } from "rapid-cortex-shared";
import { defaultTenantConfig } from "../config-service.js";
import { buildConnectStartResult, eventLocaleHint } from "./get-agency-for-number.js";

describe("GetAgencyConfigForNumber Connect start", () => {
  it("returns BCP-47 language and per-locale greeting bags", () => {
    const config = {
      ...defaultTenantConfig("springfield"),
      agencyName: "Springfield Police Department",
      agencyShortName: "Springfield PD",
      tenantCity: "City of Springfield",
      defaultLanguageCode: "es-US",
      callAssistGreeting: {
        mode: "stay_on_line" as const,
        cityName: "City of Springfield",
        agencyName: "Springfield Police Department",
        lineDescription: "non-emergency service line",
        escalationMode: "announce_and_transfer" as const,
        speakEscalationAnnouncement: true,
        enableColdClimateIntents: false,
        enableLiveAgentHandoff: true,
        greetingPreviewConfirmed: true,
      },
    };
    const result = buildConnectStartResult({
      agencyId: "springfield",
      locale: resolveConnectStartLocale({ tenantDefault: config.defaultLanguageCode }),
      config,
      identity: { ani: "+18165550100", aliAddress: "4200 Main", apartmentSuite: "4B" },
      agencyShortName: "Springfield PD",
    });
    expect(result.language).toBe("es-US");
    expect(result.greetingText).toMatch(/¿En qué puedo ayudarle hoy\?/i);
    expect(result["greeting_zh_CN"]).toContain("非紧急");
    expect(result["greeting_ar_AE"]).toContain("غير الطارئة");
    expect(result["transferPrompt_tl_PH"]).toMatch(/Pakihintay/i);
    expect(result["errorPrompt_vi_VN"]).toMatch(/sự cố/);
    expect(result.ani).toBe("+18165550100");
    expect(result.language).not.toBe("es");
    expect(result.language).not.toBe("en");
    expect(result.greetingText.startsWith("Thank you for calling. I'm BellaCort, an AI assistant.")).toBe(true);
    expect(result.openingLine).toBe("");
    expect(result.voiceEngine).toBe("LEX_POLLY");
    const nova = buildConnectStartResult({
      agencyId: "springfield",
      locale: "en-US",
      config: { ...config, novaSonicEnabled: true },
      identity: { ani: "+18165550100", aliAddress: "4200 Main", apartmentSuite: "4B" },
      agencyShortName: "Springfield PD",
    });
    expect(nova.voiceEngine).toBe("NOVA_SONIC");
    expect(nova.novaSonicModelId).toBe("amazon.nova-2-5-sonic");
    expect(result.qaTag).toBe(NEXCORTIQ_CONVERSATIONAL_QA_TAG);
    expect(["staging", "production"]).toContain(result.conversationalCohort);
    const staged = buildConnectStartResult({
      agencyId: "springfield",
      locale: "en-US",
      config,
      identity: { ani: "+18165550100" },
      agencyShortName: "Springfield PD",
      contactId: "force-staging-check",
    });
    expect(staged.qaTag).toBe(NEXCORTIQ_CONVERSATIONAL_QA_TAG);
    expect(staged.conversationalCohort).toBe(
      buildConnectStartResult({
        agencyId: "springfield",
        locale: "en-US",
        config,
        identity: { ani: "+18165550100" },
        agencyShortName: "Springfield PD",
        contactId: "force-staging-check",
      }).conversationalCohort,
    );
  });

  it("prefers an event locale over the tenant default", () => {
    expect(
      eventLocaleHint({
        Details: { ContactData: { Attributes: { language: "zh-HK" } } },
      }),
    ).toBe("zh-HK");
    expect(resolveConnectStartLocale({ eventLocale: "ar", tenantDefault: "en-US" })).toBe("ar-AE");
  });
});
