import { z } from "zod";
import { NEXIQ_PRODUCT_NAME, assistantNameSchema, resolveAssistantName, withNexiqOpening } from "./nexiq-identity.js";
import { evaluateSafety, isImmutableEmergency } from "./safety.js";

export const GREETING_MODES = ["hang_up", "stay_on_line", "custom"] as const;
export type GreetingMode = (typeof GREETING_MODES)[number];

export const ESCALATION_MODES = ["announce_and_transfer", "announce_and_end", "silent_transfer"] as const;
export type EscalationMode = (typeof ESCALATION_MODES)[number];

export const callAssistGreetingConfigSchema = z.object({
  mode: z.enum(GREETING_MODES),
  cityName: z.string().max(200),
  agencyName: z.string().max(200),
  lineDescription: z.string().min(1).max(120),
  customGreetingText: z.string().max(2000).optional(),
  localizedGreetings: z.record(z.string(), z.string().max(2000)).optional(),
  escalationMode: z.enum(ESCALATION_MODES),
  emergencyTransferNumber: z.string().max(32).optional(),
  emergencyTransferQueue: z.string().max(256).optional(),
  speakEscalationAnnouncement: z.boolean(),
  escalationAnnouncementText: z.string().max(2000).optional(),
  enableColdClimateIntents: z.boolean(),
  enableLiveAgentHandoff: z.boolean(),
  greetingPreviewConfirmed: z.boolean().optional(),
  /** Agency-chosen assistant name. Empty or unset = BellaCort. Validated; cannot carry prompt text. */
  assistantName: assistantNameSchema.optional(),
});
export type CallAssistGreetingConfig = z.infer<typeof callAssistGreetingConfigSchema>;

export const callAssistGreetingConfigPatchSchema = callAssistGreetingConfigSchema.partial();
export type CallAssistGreetingConfigPatch = z.infer<typeof callAssistGreetingConfigPatchSchema>;

/** Continues after NEXIQ_OPENING_GREETING — city, 911 rule, then the intake invite. */
export const GREETING_TEMPLATES: Record<Exclude<GreetingMode, "custom">, string> = {
  hang_up: [
    "This is the {lineDescription} for {cityName}.",
    "If you are experiencing an emergency or there is an immediate threat to life or safety,",
    "please hang up and dial 9-1-1.",
    "Otherwise, how can I help with your non-emergency request?",
  ].join(" "),

  stay_on_line: [
    "This is the {lineDescription} for {cityName}.",
    "If this is a life-threatening emergency, hang up and dial 9-1-1.",
    "How can I help you today?",
  ].join(" "),
};

export const DEFAULT_ES_GREETING_TEMPLATES: Record<Exclude<GreetingMode, "custom">, string> = {
  hang_up: [
    "Esta es la {lineDescription} de {cityName}.",
    "Si está experimentando una emergencia o existe una amenaza inmediata a la vida o la seguridad,",
    "por favor cuelgue y llame al 9-1-1.",
    "De lo contrario, ¿en qué puedo ayudarle con su solicitud no urgente?",
  ].join(" "),

  stay_on_line: [
    "Esta es la {lineDescription} de {cityName}.",
    "Si esto es una emergencia que amenaza la vida, cuelgue y llame al 9-1-1.",
    "¿En qué puedo ayudarle hoy?",
  ].join(" "),
};

export const DEFAULT_ESCALATION_ANNOUNCEMENTS: Record<EscalationMode, string> = {
  announce_and_transfer: [
    "Based on what you've described, this sounds like an emergency.",
    "I'm connecting you with an emergency dispatcher right now.",
    "Please stay on the line and do not hang up.",
  ].join(" "),

  announce_and_end: [
    "Based on what you've described, this sounds like an emergency.",
    "Please hang up immediately and dial 9-1-1.",
    "Emergency dispatchers are available 24 hours a day.",
  ].join(" "),

  silent_transfer: "",
};

export const DEFAULT_ES_ESCALATION_ANNOUNCEMENTS: Record<EscalationMode, string> = {
  announce_and_transfer: [
    "Según lo que ha descrito, esto parece ser una emergencia.",
    "Le estoy comunicando con un despachador de emergencias ahora mismo.",
    "Por favor permanezca en la línea y no cuelgue.",
  ].join(" "),

  announce_and_end: [
    "Según lo que ha descrito, esto parece ser una emergencia.",
    "Por favor cuelgue inmediatamente y llame al 9-1-1.",
    "Los despachadores de emergencias están disponibles las 24 horas del día.",
  ].join(" "),

  silent_transfer: "",
};

const DEFAULT_ZH_CN_GREETING_TEMPLATES: Record<Exclude<GreetingMode, "custom">, string> = {
  hang_up: [
    "这里是{cityName}的非紧急服务热线。",
    "如果您正在经历紧急情况，或生命安全受到直接威胁，请挂断并拨打9-1-1。",
    "否则请问有什么可以帮您？",
  ].join(""),
  stay_on_line: [
    "这里是{cityName}的非紧急服务热线。",
    "如果这是危及生命的紧急情况，请挂断并拨打9-1-1。",
    "请问有什么可以帮您？",
  ].join(""),
};

const DEFAULT_ZH_HK_GREETING_TEMPLATES: Record<Exclude<GreetingMode, "custom">, string> = {
  hang_up: [
    "呢度係{cityName}嘅非緊急服務熱線。",
    "如果你正經歷緊急情況，或者生命安全受到即時威脅，請掛線並打9-1-1。",
    "否則有咩可以幫到你？",
  ].join(""),
  stay_on_line: [
    "呢度係{cityName}嘅非緊急服務熱線。",
    "如果呢個係危及生命嘅緊急情況，請掛線並打9-1-1。",
    "有咩可以幫到你？",
  ].join(""),
};

const DEFAULT_TL_GREETING_TEMPLATES: Record<Exclude<GreetingMode, "custom">, string> = {
  hang_up: [
    "Ito ang non-emergency na linya ng {cityName}.",
    "Kung emergency o may agarang banta sa buhay o kaligtasan, mangyaring ibaba at tumawag sa 9-1-1.",
    "Kung hindi, paano po kita matutulungan?",
  ].join(" "),
  stay_on_line: [
    "Ito ang non-emergency na linya ng {cityName}.",
    "Kung life-threatening emergency ito, ibaba at tumawag sa 9-1-1.",
    "Paano po kita matutulungan ngayon?",
  ].join(" "),
};

const DEFAULT_VI_GREETING_TEMPLATES: Record<Exclude<GreetingMode, "custom">, string> = {
  hang_up: [
    "Đây là đường dây không khẩn cấp của {cityName}.",
    "Nếu đây là trường hợp khẩn cấp hoặc có đe dọa tức thời đến tính mạng, hãy cúp máy và gọi 9-1-1.",
    "Nếu không, tôi có thể giúp gì cho bạn?",
  ].join(" "),
  stay_on_line: [
    "Đây là đường dây không khẩn cấp của {cityName}.",
    "Nếu đây là trường hợp khẩn cấp đe dọa tính mạng, hãy cúp máy và gọi 9-1-1.",
    "Hôm nay tôi có thể giúp gì cho bạn?",
  ].join(" "),
};

const DEFAULT_AR_GREETING_TEMPLATES: Record<Exclude<GreetingMode, "custom">, string> = {
  hang_up: [
    "هذا هو خط الخدمة غير الطارئة لـ {cityName}.",
    "إذا كنتم تواجهون حالة طارئة أو تهديداً فورياً للحياة أو السلامة، يرجى إنهاء المكالمة والاتصال بالرقم 9-1-1.",
    "وإلا فكيف يمكنني مساعدتكم؟",
  ].join(" "),
  stay_on_line: [
    "هذا هو خط الخدمة غير الطارئة لـ {cityName}.",
    "إذا كانت هذه حالة طارئة تهدد الحياة، أنهوا المكالمة واتصلوا بالرقم 9-1-1.",
    "كيف يمكنني مساعدتكم اليوم؟",
  ].join(" "),
};

const DEFAULT_ZH_CN_ESCALATION = {
  announce_and_transfer:
    "根据您描述的情况，这听起来像紧急情况。我现在为您接通紧急调度员。请不要挂断。",
  announce_and_end: "根据您描述的情况，这听起来像紧急情况。请立即挂断并拨打9-1-1。紧急调度全天24小时值守。",
  silent_transfer: "",
};

const DEFAULT_ZH_HK_ESCALATION = {
  announce_and_transfer:
    "根據你講嘅情況，呢個好似緊急。我而家幫你接通緊急調度員。請唔好掛線。",
  announce_and_end: "根據你講嘅情況，呢個好似緊急。請即刻掛線並打9-1-1。緊急調度全日二十四小時。",
  silent_transfer: "",
};

const DEFAULT_TL_ESCALATION = {
  announce_and_transfer:
    "Base sa inilarawan ninyo, parang emergency ito. Ikinokonekta ko kayo sa emergency dispatcher ngayon. Manatili po sa linya at huwag ibaba.",
  announce_and_end:
    "Base sa inilarawan ninyo, parang emergency ito. Ibaba po agad at tumawag sa 9-1-1. Available ang emergency dispatchers 24 oras.",
  silent_transfer: "",
};

const DEFAULT_VI_ESCALATION = {
  announce_and_transfer:
    "Dựa trên mô tả của bạn, đây có vẻ là trường hợp khẩn cấp. Tôi đang kết nối bạn với điều phối viên khẩn cấp. Xin giữ máy, đừng cúp.",
  announce_and_end:
    "Dựa trên mô tả của bạn, đây có vẻ là trường hợp khẩn cấp. Hãy cúp máy ngay và gọi 9-1-1. Điều phối khẩn cấp trực 24 giờ.",
  silent_transfer: "",
};

const DEFAULT_AR_ESCALATION = {
  announce_and_transfer:
    "بناءً على ما وصفتم، يبدو أن هذه حالة طارئة. سأوصلكم الآن بمُنسّق الطوارئ. يرجى البقاء على الخط وعدم إنهاء المكالمة.",
  announce_and_end:
    "بناءً على ما وصفتم، يبدو أن هذه حالة طارئة. يرجى إنهاء المكالمة فوراً والاتصال بالرقم 9-1-1. منسقو الطوارئ متاحون على مدار الساعة.",
  silent_transfer: "",
};

export const FALLBACK_GREETING =
  `You've reached ${NEXIQ_PRODUCT_NAME}, a non-emergency service line. If this is an emergency, please dial 9-1-1. Otherwise, stay on the line and I can assist you.`;

export const FALLBACK_GREETING_ES =
  "Ha llamado a NexCort Connect, una línea de servicio no urgente. Si esto es una emergencia, por favor llame al 9-1-1. De lo contrario, permanezca en la línea y puedo ayudarle.";

export const FALLBACK_GREETING_ZH_CN =
  "这里是 NexCort Connect 非紧急服务热线。如果这是紧急情况，请拨打9-1-1。否则请不要挂断，我可以协助您。";

export const FALLBACK_GREETING_ZH_HK =
  "呢度係 NexCort Connect 非緊急服務熱線。如果呢個係緊急情況，請打9-1-1。否則請唔好掛線，我可以幫你。";

export const FALLBACK_GREETING_TL =
  "Nakatawag kayo sa NexCort Connect, ang non-emergency service line. Kung emergency po ito, tumawag sa 9-1-1. Kung hindi, manatili po sa linya at matutulungan kita.";

export const FALLBACK_GREETING_VI =
  "Bạn đã gọi đến NexCort Connect, đường dây dịch vụ không khẩn cấp. Nếu đây là trường hợp khẩn cấp, hãy gọi 9-1-1. Nếu không, vui lòng giữ máy, tôi có thể hỗ trợ bạn.";

export const FALLBACK_GREETING_AR =
  "لقد اتصلتم بـ NexCort Connect، خط الخدمة غير الطارئة. إذا كانت هذه حالة طارئة، يرجى الاتصال بالرقم 9-1-1. وإلا فابقوا على الخط ويمكنني مساعدتكم.";

export const INTAKE_PROMPT_EN = "How can I help you today?";
/** Spoken after the greeting when Connect starts Lex. Never “Go ahead.” */
export const CONNECT_LEX_START_PROMPT =
  "Please tell me what you need help with, including the address or closest intersection.";
export const INTAKE_PROMPT_ES = "¿En qué puedo ayudarle hoy?";
export const INTAKE_PROMPT_ZH_CN = "今天有什么可以帮您？";
export const INTAKE_PROMPT_ZH_HK = "今日有咩可以幫到你？";
export const INTAKE_PROMPT_TL = "Paano po kita matutulungan ngayon?";
export const INTAKE_PROMPT_VI = "Hôm nay tôi có thể giúp gì cho bạn?";
export const INTAKE_PROMPT_AR = "كيف يمكنني مساعدتكم اليوم؟";

export const DEFAULT_LINE_DESCRIPTION = "non-emergency service line";

export const DEFAULT_GREETING_CONFIG: CallAssistGreetingConfig = {
  mode: "stay_on_line",
  cityName: "",
  agencyName: "",
  lineDescription: DEFAULT_LINE_DESCRIPTION,
  localizedGreetings: {
    "es-US": "",
  },
  escalationMode: "announce_and_transfer",
  emergencyTransferNumber: "",
  emergencyTransferQueue: "",
  speakEscalationAnnouncement: true,
  enableColdClimateIntents: false,
  enableLiveAgentHandoff: true,
  greetingPreviewConfirmed: false,
};

/**
 * Telephony already delivered the opening sequence. Downstream AI must not re-introduce itself.
 */
export const CALL_ASSIST_OPENING_SEQUENCE_PROMPT = `OPENING SEQUENCE

At the start of every session:
1. The telephony layer already spoke the full greeting (identity, city,
   911 rule, and "How can I help you today?").
   Do NOT repeat the greeting, the 911 disclaimer, or "How can I help?"
2. After that greeting: stop talking and listen.
   Your first spoken turn is a response to the caller, or one short
   follow-up if they only gave a fragment. Do not fill silence with
   another welcome.
3. One question per turn. Do not ask multiple questions at once.

WHEN TO START AND STOP TALKING

Start talking only when:
- The caller finished a full thought, or
- You need the next single missing field, or
- You must confirm an address once, or
- You are giving a report number or announcing a transfer.

Stop talking immediately when:
- The caller starts speaking (barge-in) — drop the rest of your sentence,
- You finished one question,
- You said the report number,
- You said you are transferring,
- Emergency handoff is triggered — speak the escalation line once, then stop.

EMERGENCY MONITORING

On every turn, before formulating a response:
1. Run emergency signal detection on the caller's message.
2. If any emergency signal is detected, IMMEDIATELY stop all intake.
3. Speak the escalation announcement (provided in session context).
4. Trigger the transfer or end-session action.
5. Do not ask follow-up questions, confirm details, or collect remaining fields.
   The caller's safety is the only priority once escalation is triggered.

ESCALATION ANNOUNCEMENT BEHAVIOR

If escalationMode = announce_and_transfer:
  Say: [escalationAnnouncement from session context]
  Then: transfer to emergency queue (do not end session yourself)

If escalationMode = announce_and_end:
  Say: [escalationAnnouncement from session context]
  Then: end the session

If escalationMode = silent_transfer:
  Say nothing. Trigger transfer immediately.

LANGUAGE

Respond in the same language the caller is using.
If the caller switches languages mid-session, switch with them.
If the caller's language is not supported by the current Lex locale,
  classify as RequestHuman with subtype LanguageNotHandled and trigger human handoff.`;

/**
 * Hard terminal after intake. Without this, Nova Sonic has no next state after an
 * address readback and falls back to re-greeting.
 */
export const INTAKE_COMPLETION_PROTOCOL = `INTAKE COMPLETION PROTOCOL — CRITICAL

After you confirm the street address (caller says yes / that's right / correct):
1. Do NOT greet. Do NOT ask how you can help. Do NOT re-introduce yourself.
2. If any required field is still missing, ask only that one field.
3. When intake is complete, you must do exactly one terminal action:

   REPORT NUMBER (preferred when the system gave you a reference number):
   Say: "Okay. We've got it. Your report number is [exact number]. Use that if you call back."
   Then stop talking. End the turn. Do not ask another question.

   TRANSFER (when session context says transfer, or you cannot finish the report):
   Say the transfer line once. Then stop talking.

4. Never loop back to the opening greeting after address confirmation.
5. Never invent a report number. Use only the exact number from session context.
   If no number was provided and transfer is not required, ask one short missing-field
   question — still do not re-greet.`;

export function interpolateGreeting(template: string, config: CallAssistGreetingConfig): string {
  return template
    .replace(/\{cityName\}/g, config.cityName.trim())
    .replace(/\{agencyName\}/g, config.agencyName.trim())
    .replace(/\{lineDescription\}/g, config.lineDescription.trim() || DEFAULT_LINE_DESCRIPTION)
    .replace(/\{assistantName\}/g, resolveAssistantName(config.assistantName));
}

/** Lex localeId is en_US; greeting maps use BCP-47 en-US. */
export function normalizeGreetingLocale(locale: string | undefined | null): string {
  const raw = (locale ?? "en-US").trim().replace(/_/g, "-");
  if (!raw) return "en-US";
  const lower = raw.toLowerCase();
  if (lower.startsWith("es")) return "es-US";
  if (lower.startsWith("zh-hk") || lower.startsWith("yue")) return "zh-HK";
  if (lower.startsWith("zh")) return "zh-CN";
  if (lower.startsWith("tl") || lower.startsWith("fil")) return "tl-PH";
  if (lower.startsWith("vi")) return "vi-VN";
  if (lower.startsWith("ar")) return "ar-AE";
  if (lower.startsWith("en")) return "en-US";
  return raw;
}

function localizedOverride(config: CallAssistGreetingConfig, locale: string): string | undefined {
  const map = config.localizedGreetings;
  if (!map) return undefined;
  const normalized = normalizeGreetingLocale(locale);
  const underscored = normalized.replace("-", "_");
  const candidates = [locale, normalized, underscored, locale.replace(/_/g, "-"), locale.replace(/-/g, "_")];
  for (const key of candidates) {
    const value = map[key]?.trim();
    if (value) return value;
  }
  return undefined;
}

export function buildGreeting(config: CallAssistGreetingConfig, locale = "en-US"): string {
  const normalized = normalizeGreetingLocale(locale);
  const override = localizedOverride(config, locale);
  if (override) return withNexiqOpening(interpolateGreeting(override, config), config.assistantName);

  if (config.mode === "custom" && config.customGreetingText?.trim()) {
    return withNexiqOpening(interpolateGreeting(config.customGreetingText, config), config.assistantName);
  }

  const templateMode: Exclude<GreetingMode, "custom"> =
    config.mode === "hang_up" ? "hang_up" : "stay_on_line";

  const templates: Record<string, Record<Exclude<GreetingMode, "custom">, string>> = {
    "es-US": DEFAULT_ES_GREETING_TEMPLATES,
    "zh-CN": DEFAULT_ZH_CN_GREETING_TEMPLATES,
    "zh-HK": DEFAULT_ZH_HK_GREETING_TEMPLATES,
    "tl-PH": DEFAULT_TL_GREETING_TEMPLATES,
    "vi-VN": DEFAULT_VI_GREETING_TEMPLATES,
    "ar-AE": DEFAULT_AR_GREETING_TEMPLATES,
  };
  const localized = templates[normalized];
  if (localized) {
    return withNexiqOpening(interpolateGreeting(localized[templateMode], config), config.assistantName);
  }
  return withNexiqOpening(interpolateGreeting(GREETING_TEMPLATES[templateMode], config), config.assistantName);
}

/** Format E.164 → US national for spoken/welcome copy (e.g. +18165550199 → (816) 555-0199). */
export function formatE164AsUsNational(e164: string | null | undefined): string | null {
  const digits = (e164 ?? "").replace(/\D/g, "");
  const ten =
    digits.length === 11 && digits.startsWith("1")
      ? digits.slice(1)
      : digits.length === 10
        ? digits
        : "";
  if (!ten) return null;
  return `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`;
}

/**
 * Append SMS channel tip to the voice welcome.
 * Note: Connect language menu already uses DTMF 1–7, so we do not say "press 6".
 */
export function appendVoiceSmsChannelTip(
  greeting: string,
  smsE164: string | null | undefined,
  locale = "en-US",
): string {
  const national = formatE164AsUsNational(smsE164);
  if (!national || !greeting.trim()) return greeting;
  if (greeting.includes(national)) return greeting;
  const normalized = normalizeGreetingLocale(locale);
  const tip =
    normalized === "es-US"
      ? `También puede enviarnos un mensaje de texto al ${national}.`
      : `You can also text us at ${national}.`;
  return `${greeting.trim()} ${tip}`;
}

export function buildEscalationAnnouncement(
  config: CallAssistGreetingConfig,
  locale = "en-US",
): string {
  if (config.escalationMode === "silent_transfer" || !config.speakEscalationAnnouncement) {
    return "";
  }
  if (config.escalationAnnouncementText?.trim()) {
    return interpolateGreeting(config.escalationAnnouncementText, config);
  }
  const normalized = normalizeGreetingLocale(locale);
  const announcements: Record<string, Record<EscalationMode, string>> = {
    "es-US": DEFAULT_ES_ESCALATION_ANNOUNCEMENTS,
    "zh-CN": DEFAULT_ZH_CN_ESCALATION,
    "zh-HK": DEFAULT_ZH_HK_ESCALATION,
    "tl-PH": DEFAULT_TL_ESCALATION,
    "vi-VN": DEFAULT_VI_ESCALATION,
    "ar-AE": DEFAULT_AR_ESCALATION,
  };
  const localized = announcements[normalized];
  if (localized) return localized[config.escalationMode];
  return DEFAULT_ESCALATION_ANNOUNCEMENTS[config.escalationMode];
}

export function intakePromptForLocale(locale = "en-US"): string {
  switch (normalizeGreetingLocale(locale)) {
    case "es-US":
      return INTAKE_PROMPT_ES;
    case "zh-CN":
      return INTAKE_PROMPT_ZH_CN;
    case "zh-HK":
      return INTAKE_PROMPT_ZH_HK;
    case "tl-PH":
      return INTAKE_PROMPT_TL;
    case "vi-VN":
      return INTAKE_PROMPT_VI;
    case "ar-AE":
      return INTAKE_PROMPT_AR;
    default:
      return INTAKE_PROMPT_EN;
  }
}

export function fallbackGreetingForLocale(locale = "en-US", assistantName?: string | null): string {
  switch (normalizeGreetingLocale(locale)) {
    case "es-US":
      return withNexiqOpening(FALLBACK_GREETING_ES, assistantName);
    case "zh-CN":
      return withNexiqOpening(FALLBACK_GREETING_ZH_CN, assistantName);
    case "zh-HK":
      return withNexiqOpening(FALLBACK_GREETING_ZH_HK, assistantName);
    case "tl-PH":
      return withNexiqOpening(FALLBACK_GREETING_TL, assistantName);
    case "vi-VN":
      return withNexiqOpening(FALLBACK_GREETING_VI, assistantName);
    case "ar-AE":
      return withNexiqOpening(FALLBACK_GREETING_AR, assistantName);
    default:
      return withNexiqOpening(FALLBACK_GREETING, assistantName);
  }
}

export type EscalationCheck = {
  escalate: boolean;
  announcement: string;
  action: EscalationMode | "continue";
};

/**
 * Safety Engine still decides *whether* to escalate. Greeting config only
 * decides what (if anything) is spoken and whether telephony transfers or ends.
 */
export function checkEscalation(
  utterance: string,
  config: CallAssistGreetingConfig,
  locale = "en-US",
): EscalationCheck {
  const safety = evaluateSafety(utterance);
  if (!isImmutableEmergency(safety)) {
    return { escalate: false, announcement: "", action: "continue" };
  }
  return {
    escalate: true,
    announcement: buildEscalationAnnouncement(config, locale),
    action: config.escalationMode,
  };
}

export function isCallAssistGreetingReady(config: CallAssistGreetingConfig): boolean {
  return Boolean(config.cityName.trim() && config.agencyName.trim());
}

export function greetingActivationBlockedReason(config: CallAssistGreetingConfig): string | null {
  if (!config.cityName.trim()) {
    return "City name is required before NexCort Connect can go live. A greeting without a city sounds like a scam call.";
  }
  if (!config.agencyName.trim()) {
    return "Agency name is required before NexCort Connect can go live.";
  }
  if (config.mode === "custom" && !config.customGreetingText?.trim()) {
    return "Custom greeting text is required when greeting mode is Custom.";
  }
  if (!config.greetingPreviewConfirmed) {
    return "An agency administrator must preview and confirm the greeting before first use.";
  }
  return null;
}

export type GreetingTenantFields = {
  callAssistGreeting?: CallAssistGreetingConfig | null;
  tenantCity?: string | null;
  agencyName?: string | null;
  agencyDisplayName?: string | null;
  agencyShortName?: string | null;
  emergencyDestination?: string | null;
  connectEmergencyQueueArn?: string | null;
};

function templateMode(mode: GreetingMode | undefined): Exclude<GreetingMode, "custom"> {
  return mode === "hang_up" ? "hang_up" : "stay_on_line";
}

export function withDefaultLocalizedGreetings(config: CallAssistGreetingConfig): CallAssistGreetingConfig {
  const mode = templateMode(config.mode);
  const existing = { ...(config.localizedGreetings ?? {}) };
  const defaults: Record<string, string> = {
    "es-US": interpolateGreeting(DEFAULT_ES_GREETING_TEMPLATES[mode], config),
    "zh-CN": interpolateGreeting(DEFAULT_ZH_CN_GREETING_TEMPLATES[mode], config),
    "zh-HK": interpolateGreeting(DEFAULT_ZH_HK_GREETING_TEMPLATES[mode], config),
    "tl-PH": interpolateGreeting(DEFAULT_TL_GREETING_TEMPLATES[mode], config),
    "vi-VN": interpolateGreeting(DEFAULT_VI_GREETING_TEMPLATES[mode], config),
    "ar-AE": interpolateGreeting(DEFAULT_AR_GREETING_TEMPLATES[mode], config),
  };
  for (const [key, value] of Object.entries(defaults)) {
    const underscored = key.replace("-", "_");
    if (!existing[key]?.trim() && !existing[underscored]?.trim()) {
      existing[key] = value;
    }
  }
  return { ...config, localizedGreetings: existing };
}

export function defaultGreetingConfig(seed?: {
  cityName?: string;
  agencyName?: string;
  previewConfirmed?: boolean;
  emergencyTransferNumber?: string;
  emergencyTransferQueue?: string;
}): CallAssistGreetingConfig {
  const base: CallAssistGreetingConfig = {
    ...DEFAULT_GREETING_CONFIG,
    cityName: seed?.cityName?.trim() ?? "",
    agencyName: seed?.agencyName?.trim() ?? "",
    emergencyTransferNumber: seed?.emergencyTransferNumber ?? "",
    emergencyTransferQueue: seed?.emergencyTransferQueue ?? "",
    greetingPreviewConfirmed: Boolean(seed?.previewConfirmed && seed.cityName?.trim() && seed.agencyName?.trim()),
  };
  return withDefaultLocalizedGreetings(base);
}

export function resolveGreetingConfig(tenant: GreetingTenantFields | null | undefined): CallAssistGreetingConfig {
  const stored = tenant?.callAssistGreeting;
  const cityName = stored?.cityName?.trim() || tenant?.tenantCity?.trim() || "";
  const agencyName =
    stored?.agencyName?.trim() || tenant?.agencyName?.trim() || tenant?.agencyDisplayName?.trim() || "";
  const merged: CallAssistGreetingConfig = {
    ...DEFAULT_GREETING_CONFIG,
    ...(stored ?? {}),
    cityName,
    agencyName,
    lineDescription: stored?.lineDescription?.trim() || DEFAULT_LINE_DESCRIPTION,
    emergencyTransferNumber:
      stored?.emergencyTransferNumber?.trim() || tenant?.emergencyDestination?.trim() || "",
    emergencyTransferQueue:
      stored?.emergencyTransferQueue?.trim() || tenant?.connectEmergencyQueueArn?.trim() || "",
  };
  return withDefaultLocalizedGreetings(merged);
}

const GREETING_IDENTITY_KEYS = [
  "mode",
  "cityName",
  "agencyName",
  "lineDescription",
  "customGreetingText",
  "assistantName",
] as const;

export function mergeGreetingConfig(
  current: CallAssistGreetingConfig,
  patch: CallAssistGreetingConfigPatch,
): CallAssistGreetingConfig {
  const next: CallAssistGreetingConfig = {
    ...current,
    ...patch,
    localizedGreetings: patch.localizedGreetings
      ? { ...(current.localizedGreetings ?? {}), ...patch.localizedGreetings }
      : current.localizedGreetings,
  };
  const identityChanged = GREETING_IDENTITY_KEYS.some((key) => patch[key] !== undefined && patch[key] !== current[key]);
  if (identityChanged && patch.greetingPreviewConfirmed === undefined) {
    next.greetingPreviewConfirmed = false;
  }
  return withDefaultLocalizedGreetings(next);
}

export function greetingSessionAttributes(
  agencyId: string,
  locale: string,
  config: CallAssistGreetingConfig,
  now = new Date(),
): Record<string, string> {
  const normalized = normalizeGreetingLocale(locale);
  return {
    agencyId,
    locale: normalized,
    greetingDelivered: "true",
    greetingMode: config.mode,
    escalationMode: config.escalationMode,
    emergencyTransferNumber: config.emergencyTransferNumber ?? "",
    emergencyTransferQueue: config.emergencyTransferQueue ?? "",
    enableColdClimate: String(config.enableColdClimateIntents),
    enableLiveAgentHandoff: String(config.enableLiveAgentHandoff),
    intakeStarted: "false",
    escalationTriggered: "false",
    sessionStartedAt: now.toISOString(),
    escalationAnnouncement: buildEscalationAnnouncement(config, normalized),
  };
}
