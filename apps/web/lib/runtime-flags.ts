import { isPilotTestModeEnabled } from "./pilot-test-mode";

const NEXT_PUBLIC_FLAG_VALUES: Record<string, string | undefined> = {
  NEXT_PUBLIC_OFFLINE_DEMO_MODE: process.env.NEXT_PUBLIC_OFFLINE_DEMO_MODE,
  NEXT_PUBLIC_ENABLE_TRAINING_TRANSCRIPT_STREAM: process.env.NEXT_PUBLIC_ENABLE_TRAINING_TRANSCRIPT_STREAM,
  NEXT_PUBLIC_ENABLE_QA_SCORING: process.env.NEXT_PUBLIC_ENABLE_QA_SCORING,
  NEXT_PUBLIC_ENABLE_INCIDENT_MEDIA: process.env.NEXT_PUBLIC_ENABLE_INCIDENT_MEDIA,
  NEXT_PUBLIC_ENABLE_CALLER_MEDIA: process.env.NEXT_PUBLIC_ENABLE_CALLER_MEDIA,
  NEXT_PUBLIC_ENABLE_LIVE_VIDEO: process.env.NEXT_PUBLIC_ENABLE_LIVE_VIDEO,
  NEXT_PUBLIC_ENABLE_SOP_PROTOCOL_AI: process.env.NEXT_PUBLIC_ENABLE_SOP_PROTOCOL_AI,
  NEXT_PUBLIC_ENABLE_SOP_INTELLIGENCE: process.env.NEXT_PUBLIC_ENABLE_SOP_INTELLIGENCE,
  NEXT_PUBLIC_ENABLE_NON_EMERGENCY_TRIAGE: process.env.NEXT_PUBLIC_ENABLE_NON_EMERGENCY_TRIAGE,
  NEXT_PUBLIC_ENABLE_NG911_ASSIST: process.env.NEXT_PUBLIC_ENABLE_NG911_ASSIST,
  NEXT_PUBLIC_ENABLE_CALL_ASSIST: process.env.NEXT_PUBLIC_ENABLE_CALL_ASSIST,
  NEXT_PUBLIC_ENABLE_CALL_ASSIST_GREETING_CONFIG: process.env.NEXT_PUBLIC_ENABLE_CALL_ASSIST_GREETING_CONFIG,
  NEXT_PUBLIC_ENABLE_CALL_ASSIST_SMS_CONFIRMATION: process.env.NEXT_PUBLIC_ENABLE_CALL_ASSIST_SMS_CONFIRMATION,
  NEXT_PUBLIC_ENABLE_CALL_ASSIST_ASSISTANT_NAME: process.env.NEXT_PUBLIC_ENABLE_CALL_ASSIST_ASSISTANT_NAME,
  NEXT_PUBLIC_ENABLE_RC_TRANSLATE: process.env.NEXT_PUBLIC_ENABLE_RC_TRANSLATE,
  NEXT_PUBLIC_ENABLE_RC_TRANSLATE_VENUE: process.env.NEXT_PUBLIC_ENABLE_RC_TRANSLATE_VENUE,
  NEXT_PUBLIC_ENABLE_RC_TRANSLATE_CAMPUS: process.env.NEXT_PUBLIC_ENABLE_RC_TRANSLATE_CAMPUS,
  NEXT_PUBLIC_ENABLE_RC_TRANSLATE_HOSPITAL: process.env.NEXT_PUBLIC_ENABLE_RC_TRANSLATE_HOSPITAL,
  NEXT_PUBLIC_ENABLE_ASL_TRANSLATION: process.env.NEXT_PUBLIC_ENABLE_ASL_TRANSLATION,
  NEXT_PUBLIC_ENABLE_RAPID_VISION: process.env.NEXT_PUBLIC_ENABLE_RAPID_VISION,
  NEXT_PUBLIC_ENABLE_LIVE_ASSIST: process.env.NEXT_PUBLIC_ENABLE_LIVE_ASSIST,
  NEXT_PUBLIC_ENABLE_RAPID_VISION_NEST: process.env.NEXT_PUBLIC_ENABLE_RAPID_VISION_NEST,
  NEXT_PUBLIC_ENABLE_RAPID_VISION_WYZE: process.env.NEXT_PUBLIC_ENABLE_RAPID_VISION_WYZE,
  NEXT_PUBLIC_ENABLE_RAPID_VISION_CALLER_VIDEO: process.env.NEXT_PUBLIC_ENABLE_RAPID_VISION_CALLER_VIDEO,
  NEXT_PUBLIC_ENABLE_RAPID_VISION_DEMO: process.env.NEXT_PUBLIC_ENABLE_RAPID_VISION_DEMO,
  NEXT_PUBLIC_ENABLE_RAPID_VISION_AI_WRITER: process.env.NEXT_PUBLIC_ENABLE_RAPID_VISION_AI_WRITER,
  NEXT_PUBLIC_ENABLE_RAPID_VISION_TRANSCRIPT: process.env.NEXT_PUBLIC_ENABLE_RAPID_VISION_TRANSCRIPT,
  NEXT_PUBLIC_ENABLE_VISION_AI: process.env.NEXT_PUBLIC_ENABLE_VISION_AI,
  NEXT_PUBLIC_ENABLE_VISION_AI_CLAUDE: process.env.NEXT_PUBLIC_ENABLE_VISION_AI_CLAUDE,
  NEXT_PUBLIC_ENABLE_VISION_AI_THUMBNAILS: process.env.NEXT_PUBLIC_ENABLE_VISION_AI_THUMBNAILS,
  NEXT_PUBLIC_ENABLE_VISION_AI_WS: process.env.NEXT_PUBLIC_ENABLE_VISION_AI_WS,
  NEXT_PUBLIC_ENABLE_VISION_AI_ADMIN: process.env.NEXT_PUBLIC_ENABLE_VISION_AI_ADMIN,
  NEXT_PUBLIC_ENABLE_VERTICAL_ALERTS: process.env.NEXT_PUBLIC_ENABLE_VERTICAL_ALERTS,
  NEXT_PUBLIC_ENABLE_ENS_TEST_PROGRAM: process.env.NEXT_PUBLIC_ENABLE_ENS_TEST_PROGRAM,
  NEXT_PUBLIC_ENABLE_FOURWINDS: process.env.NEXT_PUBLIC_ENABLE_FOURWINDS,
  NEXT_PUBLIC_ENABLE_PHYSICAL_SECURITY_INGEST: process.env.NEXT_PUBLIC_ENABLE_PHYSICAL_SECURITY_INGEST,
  NEXT_PUBLIC_ENABLE_PHYSICAL_SECURITY_COMMANDS: process.env.NEXT_PUBLIC_ENABLE_PHYSICAL_SECURITY_COMMANDS,
  NEXT_PUBLIC_ENABLE_FIELD_COMMAND: process.env.NEXT_PUBLIC_ENABLE_FIELD_COMMAND,
  NEXT_PUBLIC_ENABLE_FIELD_CONFIDENCE: process.env.NEXT_PUBLIC_ENABLE_FIELD_CONFIDENCE,
  NEXT_PUBLIC_ENABLE_PREDICTIVE_STAFFING: process.env.NEXT_PUBLIC_ENABLE_PREDICTIVE_STAFFING,
  NEXT_PUBLIC_ENABLE_DISPATCHER_WELLNESS: process.env.NEXT_PUBLIC_ENABLE_DISPATCHER_WELLNESS,
  NEXT_PUBLIC_ENABLE_CALLER_CARD: process.env.NEXT_PUBLIC_ENABLE_CALLER_CARD,
  NEXT_PUBLIC_ENABLE_SUPERVISOR_PERFORMANCE: process.env.NEXT_PUBLIC_ENABLE_SUPERVISOR_PERFORMANCE,
  NEXT_PUBLIC_ENABLE_ADMIN_ANALYTICS: process.env.NEXT_PUBLIC_ENABLE_ADMIN_ANALYTICS,
  NEXT_PUBLIC_ENABLE_CROSS_JURISDICTION_SHARES: process.env.NEXT_PUBLIC_ENABLE_CROSS_JURISDICTION_SHARES,
  NEXT_PUBLIC_ENABLE_SEO_INTELLIGENCE: process.env.NEXT_PUBLIC_ENABLE_SEO_INTELLIGENCE,
  NEXT_PUBLIC_ENABLE_DECEPTION_SHIELD_UI: process.env.NEXT_PUBLIC_ENABLE_DECEPTION_SHIELD_UI,
  NEXT_PUBLIC_ENABLE_CAD_ADMIN: process.env.NEXT_PUBLIC_ENABLE_CAD_ADMIN,
  NEXT_PUBLIC_ENABLE_CAD_NATURE_MAPPING: process.env.NEXT_PUBLIC_ENABLE_CAD_NATURE_MAPPING,
  NEXT_PUBLIC_ENABLE_CAD_WRITEBACK: process.env.NEXT_PUBLIC_ENABLE_CAD_WRITEBACK,
  NEXT_PUBLIC_ENABLE_SCENARIO_CENTER: process.env.NEXT_PUBLIC_ENABLE_SCENARIO_CENTER,
  NEXT_PUBLIC_ENABLE_SLA_BACKLOG: process.env.NEXT_PUBLIC_ENABLE_SLA_BACKLOG,
  NEXT_PUBLIC_ENABLE_WAR_ROOMS: process.env.NEXT_PUBLIC_ENABLE_WAR_ROOMS,
  NEXT_PUBLIC_ENABLE_STAKEHOLDER_PAGES: process.env.NEXT_PUBLIC_ENABLE_STAKEHOLDER_PAGES,
  NEXT_PUBLIC_ENABLE_POST_INCIDENT_REVIEWS: process.env.NEXT_PUBLIC_ENABLE_POST_INCIDENT_REVIEWS,
  NEXT_PUBLIC_ENABLE_PINPOINT: process.env.NEXT_PUBLIC_ENABLE_PINPOINT,
  NEXT_PUBLIC_ENABLE_GUEST_ASSIST: process.env.NEXT_PUBLIC_ENABLE_GUEST_ASSIST,
  NEXT_PUBLIC_ENABLE_SMS_LOCATION: process.env.NEXT_PUBLIC_ENABLE_SMS_LOCATION,
  NEXT_PUBLIC_ENABLE_SILENT_TEXT: process.env.NEXT_PUBLIC_ENABLE_SILENT_TEXT,
  NEXT_PUBLIC_ENABLE_PRE_ARRIVAL_IQ: process.env.NEXT_PUBLIC_ENABLE_PRE_ARRIVAL_IQ,
  NEXT_PUBLIC_ENABLE_CALLER_TRANSLATION_REPLY: process.env.NEXT_PUBLIC_ENABLE_CALLER_TRANSLATION_REPLY,
  NEXT_PUBLIC_ENABLE_VOICE_BRIDGE: process.env.NEXT_PUBLIC_ENABLE_VOICE_BRIDGE,
  NEXT_PUBLIC_ENABLE_LIVE_STT: process.env.NEXT_PUBLIC_ENABLE_LIVE_STT,
  NEXT_PUBLIC_ENABLE_SURGE: process.env.NEXT_PUBLIC_ENABLE_SURGE,
  NEXT_PUBLIC_ENABLE_REPORTS: process.env.NEXT_PUBLIC_ENABLE_REPORTS,
  NEXT_PUBLIC_ENABLE_IQ_REPORTING: process.env.NEXT_PUBLIC_ENABLE_IQ_REPORTING,
  NEXT_PUBLIC_ENABLE_EMERGENCY_CONNECT: process.env.NEXT_PUBLIC_ENABLE_EMERGENCY_CONNECT,
  NEXT_PUBLIC_ENABLE_HOSPITAL_ROUTING: process.env.NEXT_PUBLIC_ENABLE_HOSPITAL_ROUTING,
  NEXT_PUBLIC_ENABLE_HOSPITAL_PORTAL: process.env.NEXT_PUBLIC_ENABLE_HOSPITAL_PORTAL,
  NEXT_PUBLIC_ENABLE_CALL_CONTROL: process.env.NEXT_PUBLIC_ENABLE_CALL_CONTROL,
  NEXT_PUBLIC_ENABLE_CALL_CONTROL_WS: process.env.NEXT_PUBLIC_ENABLE_CALL_CONTROL_WS,
  NEXT_PUBLIC_ENABLE_NETWORK_ACCESS_GATE: process.env.NEXT_PUBLIC_ENABLE_NETWORK_ACCESS_GATE,
  NEXT_PUBLIC_ENABLE_NETWORK_ACCESS: process.env.NEXT_PUBLIC_ENABLE_NETWORK_ACCESS,
  NEXT_PUBLIC_ENABLE_VENUE_INTELLIGENCE: process.env.NEXT_PUBLIC_ENABLE_VENUE_INTELLIGENCE,
  NEXT_PUBLIC_ENABLE_LOCATIONS_QR_ADMIN: process.env.NEXT_PUBLIC_ENABLE_LOCATIONS_QR_ADMIN,
  NEXT_PUBLIC_ENABLE_VERTICAL_ONBOARDING: process.env.NEXT_PUBLIC_ENABLE_VERTICAL_ONBOARDING,
  NEXT_PUBLIC_ENABLE_STAFF_GUIDE: process.env.NEXT_PUBLIC_ENABLE_STAFF_GUIDE,
  NEXT_PUBLIC_ENABLE_CHANNEL_MONITORING: process.env.NEXT_PUBLIC_ENABLE_CHANNEL_MONITORING,
  NEXT_PUBLIC_ENABLE_SALES_LEADS: process.env.NEXT_PUBLIC_ENABLE_SALES_LEADS,
  NEXT_PUBLIC_ENABLE_SUPPORT_FORM: process.env.NEXT_PUBLIC_ENABLE_SUPPORT_FORM,
  NEXT_PUBLIC_ENABLE_PSAP_PROSPECTS: process.env.NEXT_PUBLIC_ENABLE_PSAP_PROSPECTS,
  NEXT_PUBLIC_ENABLE_INSIDE_THE_CORTEX: process.env.NEXT_PUBLIC_ENABLE_INSIDE_THE_CORTEX,
  NEXT_PUBLIC_ENABLE_CAMPUS_CLERY: process.env.NEXT_PUBLIC_ENABLE_CAMPUS_CLERY,
  NEXT_PUBLIC_ENABLE_CLERY_MODULE: process.env.NEXT_PUBLIC_ENABLE_CLERY_MODULE,
  NEXT_PUBLIC_ENABLE_CAMPUS_EAP: process.env.NEXT_PUBLIC_ENABLE_CAMPUS_EAP,
  NEXT_PUBLIC_ENABLE_HOSTED_UI_SSO: process.env.NEXT_PUBLIC_ENABLE_HOSTED_UI_SSO,
  NEXT_PUBLIC_ENABLE_GRANT_SUCCESS_PROGRAM: process.env.NEXT_PUBLIC_ENABLE_GRANT_SUCCESS_PROGRAM,
  NEXT_PUBLIC_ENABLE_LOCATION_MAP: process.env.NEXT_PUBLIC_ENABLE_LOCATION_MAP,
  NEXT_PUBLIC_ENABLE_MAP_HOSPITALS: process.env.NEXT_PUBLIC_ENABLE_MAP_HOSPITALS,
  NEXT_PUBLIC_ENABLE_MAP_EDUCATION: process.env.NEXT_PUBLIC_ENABLE_MAP_EDUCATION,
  NEXT_PUBLIC_ENABLE_GIS: process.env.NEXT_PUBLIC_ENABLE_GIS,
  NEXT_PUBLIC_ENABLE_DEPLOYMENTS_MAP: process.env.NEXT_PUBLIC_ENABLE_DEPLOYMENTS_MAP,
  NEXT_PUBLIC_ENABLE_VENUE_OPERATIONAL_AWARENESS: process.env.NEXT_PUBLIC_ENABLE_VENUE_OPERATIONAL_AWARENESS,
  NEXT_PUBLIC_ENABLE_CAMPUS_OPERATIONAL_MAP: process.env.NEXT_PUBLIC_ENABLE_CAMPUS_OPERATIONAL_MAP,
  NEXT_PUBLIC_ENABLE_CAMPUS_BLUE_LIGHT: process.env.NEXT_PUBLIC_ENABLE_CAMPUS_BLUE_LIGHT,
  NEXT_PUBLIC_ENABLE_RCS: process.env.NEXT_PUBLIC_ENABLE_RCS,
  NEXT_PUBLIC_ENABLE_CONNECT_NEST: process.env.NEXT_PUBLIC_ENABLE_CONNECT_NEST,
  NEXT_PUBLIC_ENABLE_CONNECT_WYZE: process.env.NEXT_PUBLIC_ENABLE_CONNECT_WYZE,
  NEXT_PUBLIC_ENABLE_MILESTONE_XPROTECT: process.env.NEXT_PUBLIC_ENABLE_MILESTONE_XPROTECT,
  NEXT_PUBLIC_ENABLE_RAPID_IQ: process.env.NEXT_PUBLIC_ENABLE_RAPID_IQ,
  NEXT_PUBLIC_ENABLE_RAPID_IQ_PIPELINE: process.env.NEXT_PUBLIC_ENABLE_RAPID_IQ_PIPELINE,
  NEXT_PUBLIC_ENABLE_RAPID_IQ_INTEL: process.env.NEXT_PUBLIC_ENABLE_RAPID_IQ_INTEL,
  NEXT_PUBLIC_ENABLE_NEXIQ_SIGNALS: process.env.NEXT_PUBLIC_ENABLE_NEXIQ_SIGNALS,
  NEXT_PUBLIC_ENABLE_NEXIQ_INTEL: process.env.NEXT_PUBLIC_ENABLE_NEXIQ_INTEL,
  NEXT_PUBLIC_ENABLE_SALES_AUTOMATION: process.env.NEXT_PUBLIC_ENABLE_SALES_AUTOMATION,
  NEXT_PUBLIC_ENABLE_SALES_TOOLS: process.env.NEXT_PUBLIC_ENABLE_SALES_TOOLS,
  NEXT_PUBLIC_ENABLE_CONFERENCES: process.env.NEXT_PUBLIC_ENABLE_CONFERENCES,
  NEXT_PUBLIC_ENABLE_ESCALATION: process.env.NEXT_PUBLIC_ENABLE_ESCALATION,
  NEXT_PUBLIC_ENABLE_RMS: process.env.NEXT_PUBLIC_ENABLE_RMS,
  NEXT_PUBLIC_ENABLE_TRANSIT_CAMERAS: process.env.NEXT_PUBLIC_ENABLE_TRANSIT_CAMERAS,
  NEXT_PUBLIC_ENABLE_RC_VIDEO: process.env.NEXT_PUBLIC_ENABLE_RC_VIDEO,
  NEXT_PUBLIC_ENABLE_AUTOMATED_INVOICES: process.env.NEXT_PUBLIC_ENABLE_AUTOMATED_INVOICES,
  NEXT_PUBLIC_ENABLE_CAD_CONNECTOR: process.env.NEXT_PUBLIC_ENABLE_CAD_CONNECTOR,
  NEXT_PUBLIC_ENABLE_CAD_BRIDGE: process.env.NEXT_PUBLIC_ENABLE_CAD_BRIDGE,
  NEXT_PUBLIC_ENABLE_C2C_HUB: process.env.NEXT_PUBLIC_ENABLE_C2C_HUB,
  NEXT_PUBLIC_ENABLE_CAD_MESH: process.env.NEXT_PUBLIC_ENABLE_CAD_MESH,
  NEXT_PUBLIC_ENABLE_FEATURES_SUITE: process.env.NEXT_PUBLIC_ENABLE_FEATURES_SUITE,
  NEXT_PUBLIC_ENABLE_CONTACTS_MODULE: process.env.NEXT_PUBLIC_ENABLE_CONTACTS_MODULE,
  NEXT_PUBLIC_WEBSOCKET_URL: process.env.NEXT_PUBLIC_WEBSOCKET_URL,
  NEXT_PUBLIC_ENABLE_LOADOUT: process.env.NEXT_PUBLIC_ENABLE_LOADOUT,
  NEXT_PUBLIC_ENABLE_LOADOUT_PORTAL: process.env.NEXT_PUBLIC_ENABLE_LOADOUT_PORTAL,
  NEXT_PUBLIC_ENABLE_AI_FEATURE_GATE: process.env.NEXT_PUBLIC_ENABLE_AI_FEATURE_GATE,
  NEXT_PUBLIC_ENABLE_CONTENT_PROTECTION: process.env.NEXT_PUBLIC_ENABLE_CONTENT_PROTECTION,
  NEXT_PUBLIC_ENABLE_CONTEXT_CARDS: process.env.NEXT_PUBLIC_ENABLE_CONTEXT_CARDS,
  NEXT_PUBLIC_ENABLE_COMMAND_INTELLIGENCE: process.env.NEXT_PUBLIC_ENABLE_COMMAND_INTELLIGENCE,
  NEXT_PUBLIC_ENABLE_NEXIQ_VAULT: process.env.NEXT_PUBLIC_ENABLE_NEXIQ_VAULT,
  NEXT_PUBLIC_ENABLE_ESCORT_IQ: process.env.NEXT_PUBLIC_ENABLE_ESCORT_IQ,
  NEXT_PUBLIC_ENABLE_BUSINESS_CARDS: process.env.NEXT_PUBLIC_ENABLE_BUSINESS_CARDS,
  NEXT_PUBLIC_ENABLE_CAMPUS_ALERTS: process.env.NEXT_PUBLIC_ENABLE_CAMPUS_ALERTS,
  NEXT_PUBLIC_ENABLE_INCIDENT_INTELLIGENCE: process.env.NEXT_PUBLIC_ENABLE_INCIDENT_INTELLIGENCE,
  NEXT_PUBLIC_ENABLE_IQ_RESPONDER: process.env.NEXT_PUBLIC_ENABLE_IQ_RESPONDER,
  NEXT_PUBLIC_ENABLE_MARKETING_DASHBOARD: process.env.NEXT_PUBLIC_ENABLE_MARKETING_DASHBOARD,
};

const CAD_WRITEBACK_FLAG = "NEXT_PUBLIC_ENABLE_CAD_WRITEBACK";
const CAD_CONNECTOR_FLAG = "NEXT_PUBLIC_ENABLE_CAD_CONNECTOR";
const CHANNEL_MONITORING_FLAG = "NEXT_PUBLIC_ENABLE_CHANNEL_MONITORING";
const PHYSICAL_SECURITY_COMMANDS_FLAG = "NEXT_PUBLIC_ENABLE_PHYSICAL_SECURITY_COMMANDS";
const SCENARIO_CENTER_FLAG = "NEXT_PUBLIC_ENABLE_SCENARIO_CENTER";
const ESCORT_IQ_FLAG = "NEXT_PUBLIC_ENABLE_ESCORT_IQ";
const BUSINESS_CARDS_FLAG = "NEXT_PUBLIC_ENABLE_BUSINESS_CARDS";
const CAMPUS_ALERTS_FLAG = "NEXT_PUBLIC_ENABLE_CAMPUS_ALERTS";

function isEnabledValue(value: string | undefined): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === "1" || normalized === "true";
}

function isDisabledValue(value: string | undefined): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === "0" || normalized === "false";
}

/**
 * Operational feature gates default **on** when unset (live product surface).
 * CAD write-back and Multi-CAD Connector default **off** unless explicitly enabled.
 */
function envFlag(name: string): boolean {
  if (typeof process === "undefined") return false;
  const value = NEXT_PUBLIC_FLAG_VALUES[name] ?? process.env[name];
  if (
    name === CAD_WRITEBACK_FLAG ||
    name === CAD_CONNECTOR_FLAG ||
    name === PHYSICAL_SECURITY_COMMANDS_FLAG ||
    name === SCENARIO_CENTER_FLAG ||
    name === ESCORT_IQ_FLAG ||
    name === BUSINESS_CARDS_FLAG ||
    name === CAMPUS_ALERTS_FLAG
  ) {
    if (isEnabledValue(value)) return true;
    return false;
  }
  if (name === CHANNEL_MONITORING_FLAG) {
    if (isEnabledValue(value)) return true;
    return false;
  }
  if (isDisabledValue(value)) return false;
  if (isEnabledValue(value)) return true;
  if (isPilotTestModeEnabled()) return true;
  return true;
}

/**
 * Explicit opt-in for local/sales builds that use in-browser mock incidents without a configured API.
 * Pilot and production hosts must leave this unset so the dashboard does not show fake queue data.
 */
export function isOfflineDemoDataEnabled(): boolean {
  return isEnabledValue(NEXT_PUBLIC_FLAG_VALUES.NEXT_PUBLIC_OFFLINE_DEMO_MODE);
}

/**
 * Scripted transcript stream controls on the **dispatcher dashboard** (not `/demo`).
 * Off by default when the API is live so pilots are not nudged toward simulated traffic.
 * Enable for academy drills that POST chunks to the real API, or use offline demo mode locally.
 */
export function isTrainingTranscriptToolbarEnabled(): boolean {
  if (typeof process === "undefined") return false;
  if (isOfflineDemoDataEnabled()) return true;
  if (isPilotTestModeEnabled()) return true;
  return isEnabledValue(NEXT_PUBLIC_FLAG_VALUES.NEXT_PUBLIC_ENABLE_TRAINING_TRANSCRIPT_STREAM);
}

/** F1 automated QA scoring (sessions, templates, Bedrock structured score). Off by default. */
export function isQaScoringEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_QA_SCORING");
}

/** F2 caller media SMS + S3 upload link. Default on when unset. */
export function isIncidentMediaEnabled(): boolean {
  return (
    envFlag("NEXT_PUBLIC_ENABLE_INCIDENT_MEDIA") || envFlag("NEXT_PUBLIC_ENABLE_CALLER_MEDIA")
  );
}

/** Live video V2 caller stream + dispatcher viewer. */
export function isLiveVideoEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_LIVE_VIDEO");
}

/** F4 SOP-aware protocol surfacing (must match API ENABLE_SOP_PROTOCOL_AI). */
export function isSopProtocolEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_SOP_PROTOCOL_AI");
}

/** Supervisor SOP Intelligence (discrepancy → pattern pipeline). Default on when unset. */
export function isSopIntelligenceEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_SOP_INTELLIGENCE");
}

/** F3 non-emergency triage (must match API ENABLE_NON_EMERGENCY_TRIAGE). */
export function isNonEmergencyTriageEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_NON_EMERGENCY_TRIAGE");
}

/** NG911 assist: diversion, EIDO, Additional Data, metrics (ENABLE_NG911_ASSIST). */
export function isNg911AssistEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_NG911_ASSIST");
}

/** NexCort Connect — non-emergency AI call management (ENABLE_CALL_ASSIST). */
export function isCallAssistEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_CALL_ASSIST");
}

/** Per-agency greeting / escalation mode config. Default on when unset. */
export function isCallAssistGreetingConfigEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_CALL_ASSIST_GREETING_CONFIG");
}

/** Per-agency assistant name field (default BellaCort) in the greeting editor. Default on when unset. */
export function isCallAssistAssistantNameEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_CALL_ASSIST_ASSISTANT_NAME");
}

/** SMS confirmation of report number after intake. Default on when unset. */
export function isCallAssistSmsConfirmationEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_CALL_ASSIST_SMS_CONFIRMATION");
}

/** Translate — field / venue / campus / clinical voice translation. Default on when unset. */
export function isRcTranslateEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_RC_TRANSLATE");
}

export function isRcTranslateVenueEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_RC_TRANSLATE_VENUE");
}

export function isRcTranslateCampusEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_RC_TRANSLATE_CAMPUS");
}

export function isRcTranslateHospitalEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_RC_TRANSLATE_HOSPITAL");
}

/** NexCort Vision™ — AI visual intelligence. Default on when unset. */
export function isRapidVisionEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_RAPID_VISION");
}

/**
 * NexCort Vision™ — Google Nest camera source.
 *
 * Guards any NexCort Vision UI surface that draws from a Nest WebRTC stream
 * (dispatcher camera panel, incident media viewer, AI writer frame capture).
 *
 * Requires both the top-level NexCort Vision gate and the Nest Connect gate to
 * be live — disabling either silently disables this sub-flag so no surface
 * ever shows a Nest stream without a valid SDM token.
 *
 * Defaults **on** when unset, matching the pattern of all other NexCort Vision
 * sub-flags.
 *
 * Env: NEXT_PUBLIC_ENABLE_RAPID_VISION_NEST
 */
export function isRapidVisionNestEnabled(): boolean {
  return (
    isRapidVisionEnabled() &&
    isConnectNestEnabled() &&
    envFlag("NEXT_PUBLIC_ENABLE_RAPID_VISION_NEST")
  );
}

/** NexCort Vision™ — Wyze camera source. Requires Vision + Wyze Connect. Default on when unset. */
export function isRapidVisionWyzeEnabled(): boolean {
  return (
    isRapidVisionEnabled() &&
    isConnectWyzeEnabled() &&
    envFlag("NEXT_PUBLIC_ENABLE_RAPID_VISION_WYZE")
  );
}

export function isRapidVisionCallerVideoEnabled(): boolean {
  return isRapidVisionEnabled() && envFlag("NEXT_PUBLIC_ENABLE_RAPID_VISION_CALLER_VIDEO");
}

export function isRapidVisionDemoEnabled(): boolean {
  return isRapidVisionEnabled() && envFlag("NEXT_PUBLIC_ENABLE_RAPID_VISION_DEMO");
}

export function isRapidVisionAiWriterEnabled(): boolean {
  return isRapidVisionEnabled() && envFlag("NEXT_PUBLIC_ENABLE_RAPID_VISION_AI_WRITER");
}

/** Live camera audio → Amazon Transcribe beside WebRTC video. Default on when unset. */
export function isRapidVisionTranscriptEnabled(): boolean {
  return isRapidVisionEnabled() && envFlag("NEXT_PUBLIC_ENABLE_RAPID_VISION_TRANSCRIPT");
}

/**
 * NexCort Vision™ AI Scene Intelligence — proactive camera alerts on the dispatcher board.
 * Spec flag `NEXT_PUBLIC_ENABLE_VISION_AI`. Nested under NexCort Vision. Default on when unset.
 */
export function isRapidVisionSceneIntelEnabled(): boolean {
  return isRapidVisionEnabled() && envFlag("NEXT_PUBLIC_ENABLE_VISION_AI");
}

export function isRapidVisionSceneClaudeEnabled(): boolean {
  return isRapidVisionSceneIntelEnabled() && envFlag("NEXT_PUBLIC_ENABLE_VISION_AI_CLAUDE");
}

export function isRapidVisionSceneThumbnailsEnabled(): boolean {
  return isRapidVisionSceneIntelEnabled() && envFlag("NEXT_PUBLIC_ENABLE_VISION_AI_THUMBNAILS");
}

export function isRapidVisionSceneWsEnabled(): boolean {
  return isRapidVisionSceneIntelEnabled() && envFlag("NEXT_PUBLIC_ENABLE_VISION_AI_WS");
}

export function isRapidVisionSceneAdminEnabled(): boolean {
  return isRapidVisionSceneIntelEnabled() && envFlag("NEXT_PUBLIC_ENABLE_VISION_AI_ADMIN");
}

/**
 * Occupant mass notification (campus / venue / transit). Default on when unset.
 * Copy must say delivery is *initiated* within 3 seconds — SMS receipt at scale is not 3 seconds.
 */
export function isVerticalAlertsEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_VERTICAL_ALERTS");
}

/** Clery-aligned ENS test program (campus/venue). Default on when unset. */
export function isEnsTestProgramEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_ENS_TEST_PROGRAM");
}

/** Four Winds display takeover channel (SOC-024/025). Default on when unset. */
export function isFourwindsEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_FOURWINDS");
}

/** Fire/access event ingest. Default on when unset. */
export function isPhysicalSecurityIngestEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_PHYSICAL_SECURITY_INGEST");
}

/** Outbound lock/unlock commands — fail-closed like CAD write-back. */
export function isPhysicalSecurityCommandsEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_PHYSICAL_SECURITY_COMMANDS");
}

/** Field app 911 Dispatch module (supervisor awareness). Default on when unset. */
export function isFieldCommandEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_FIELD_COMMAND");
}

/** F6 predictive staffing intelligence (must match API ENABLE_PREDICTIVE_STAFFING). */
export function isPredictiveStaffingEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_PREDICTIVE_STAFFING");
}

/** Per-field incident picture confidence (must match API ENABLE_FIELD_CONFIDENCE). */
export function isFieldConfidenceEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_FIELD_CONFIDENCE");
}

/** F5 supervisor wellness flags API (dispatchers must never enable this client flag). */
export function isDispatcherWellnessUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_DISPATCHER_WELLNESS");
}

/** F7 caller card API + panel (must match API ENABLE_CALLER_CARD). */
export function isCallerCardEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_CALLER_CARD");
}

/** Incident Context Cards — included on all plans. Default on when unset. */
export function isContextCardsEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_CONTEXT_CARDS");
}

/** Command Intelligence dashboard (billable add-on). Default on when unset. */
export function isCommandIntelligenceEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_COMMAND_INTELLIGENCE");
}

/** NexiQ Vault historical CAD archive (billable add-on). Default on when unset. */
export function isNexiqVaultEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_NEXIQ_VAULT");
}

/** F9 supervisor performance + coaching (API routes always on when deployed). */
export function isSupervisorPerformanceUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_SUPERVISOR_PERFORMANCE");
}

/** F8 admin analytics summary + CSV (must match admin API usage). */
export function isAdminAnalyticsUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_ADMIN_ANALYTICS");
}

/** Agency Share — cross-agency incident sharing UI (must match API ENABLE_CROSS_JURISDICTION_SHARES). */
export function isCrossJurisdictionSharesUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_CROSS_JURISDICTION_SHARES");
}

/** Internal Cortex SEO Intelligence dashboard (admin-only routes + API). Off by default. */
export function isSeoIntelligenceUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_SEO_INTELLIGENCE");
}

/** Deception Shield dashboard (requires API + Dynamo; rcsuperadmin/agencyit/rcitadmin server/middleware gated). Opt-in UI. */
export function isDeceptionShieldUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_DECEPTION_SHIELD_UI");
}

/** CAD integration admin (SAM stack-1 `/api/admin/cad-*`). Default on when unset. */
export function isCadAdminUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_CAD_ADMIN");
}

/** Agency CAD nature-code → NexCort iQ type/SOP mapping editor. Default on when unset. */
export function isCadNatureMappingUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_CAD_NATURE_MAPPING");
}

/** CAD vendor write-back from dispatcher workspace (requires API Step 7). Off by default. */
export function isCadWritebackUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_CAD_WRITEBACK");
}

/** Scenario Center (demo/QA seed API). Fail-closed like CAD write-back — never default on. */
export function isScenarioCenterUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_SCENARIO_CENTER");
}

/** Multi-CAD Connector unified feed and connector admin. Off by default (fail-closed). */
export function isCadConnectorUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_CAD_CONNECTOR");
}

/** Alias used by CAD Connector nav/pages. */
export function isCadConnectorEnabled(): boolean {
  return isCadConnectorUiEnabled();
}

/** CAD-to-CAD event broker admin. Default on when unset. Live outbound still follows write-back. */
export function isCadBridgeUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_CAD_BRIDGE");
}

/** NENA EIDO CAD-to-CAD hub. Default on when unset. Live CAD writes stay fail-closed. */
export function isC2cHubUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_C2C_HUB");
}

/** Agency CAD intelligence mesh. Default on when unset. Live CAD writes stay fail-closed. */
export function isCadMeshUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_CAD_MESH");
}

/** 13-feature suite (citizens, address intel, MCI, evidence, check-in, social, …). Default on. */
export function isFeaturesSuiteUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_FEATURES_SUITE");
}

/** Call queue backlog + SLA monitoring (dispatcher/supervisor dashboards). */
export function isSlaBacklogEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_SLA_BACKLOG");
}

/** Major incident war rooms (supervisor/command collaboration). */
export function isWarRoomsEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_WAR_ROOMS");
}

/** Stakeholder / elected-official status pages for major incidents. */
export function isStakeholderPagesEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_STAKEHOLDER_PAGES");
}

/** Post-incident review documents (compliance / after-action). */
export function isPostIncidentReviewsEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_POST_INCIDENT_REVIEWS");
}

/** LiveLocation (SMS GPS link) — API ENABLE_PINPOINT. */
export function isPinpointEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_PINPOINT");
}

/**
 * Escort iQ™ (higher-ed Campus only). Fail-closed — unset/false disables.
 * Must match API `ENABLE_ESCORT_IQ` (also fail-closed). Tenant `escortIq.enabled` still required.
 */
export function isEscortIqEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_ESCORT_IQ");
}

/** Digital business cards. Fail-closed until NEXT_PUBLIC_ENABLE_BUSINESS_CARDS is true. */
export function isBusinessCardsUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_BUSINESS_CARDS");
}

/**
 * NexCort iQ Campus Alerts (higher-ed Campus only). Fail-closed — unset/false disables.
 * Must match API `ENABLE_CAMPUS_ALERTS`. Tenant `campusAlerts.enabled` still required.
 */
export function isCampusAlertsEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_CAMPUS_ALERTS");
}

/** QR/NFC Guest Assist (static page + public Claude/staff chat). Default on when unset. */
export function isGuestAssistEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_GUEST_ASSIST");
}

/** Campus/venue SMS auto-reply location links — API ENABLE_SMS_LOCATION. */
export function isSmsLocationEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_SMS_LOCATION");
}

/**
 * Silent Text (SMS → web text chat for unsafe-to-speak callers). Must align with API
 * `ENABLE_SILENT_TEXT` + AWS End User Messaging (or mock) — otherwise
 * starting a session will return ok=false and audit `SILENT_TEXT_SMS_FAILED`. Off by default.
 */
export function isSilentTextEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_SILENT_TEXT");
}

/** Pre-Arrival iQ (Response iQ guidance + ETA). Align with API `ENABLE_PRE_ARRIVAL_IQ`. Default on when unset. */
export function isPreArrivalIqEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_PRE_ARRIVAL_IQ");
}

/** Dispatcher English → caller-language reply compose + Silent Text translation UI. */
export function isCallerTranslationReplyEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_CALLER_TRANSLATION_REPLY");
}

/** Live-call telephony voice bridge (translate + TTS + SBC webhook). */
export function isVoiceBridgeEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_VOICE_BRIDGE");
}

/** Dispatcher mic → language-session + Azure/OpenAI/AWS STT audio-chunks. */
export function isLiveSttCaptureEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_LIVE_STT");
}

/** Surge View — related-call clustering (API ENABLE_SURGE). */
export function isSurgeEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_SURGE");
}

/** Agency reporting (call volume, SLA, QA, dispatcher performance). */
export function isReportsEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_REPORTS");
}

/** Multi-vertical iQ reporting on supervisor/admin dashboards. Default on when unset. */
export function isIqReportingEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_IQ_REPORTING");
}

/** Emergency Connect — hospital pre-arrival alerts (must match API ENABLE_EMERGENCY_CONNECT). */
export function isEmergencyConnectEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_EMERGENCY_CONNECT");
}

/** Hospital routing — live capacity, diversion, and transport recommendations. */
export function isHospitalRoutingEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_HOSPITAL_ROUTING");
}

/** Hospital staff portal — manual capacity updates without HL7. */
export function isHospitalPortalEnabled(): boolean {
  if (typeof process === "undefined") return false;
  const portal = NEXT_PUBLIC_FLAG_VALUES.NEXT_PUBLIC_ENABLE_HOSPITAL_PORTAL;
  const routing = NEXT_PUBLIC_FLAG_VALUES.NEXT_PUBLIC_ENABLE_HOSPITAL_ROUTING;
  if (isDisabledValue(portal) && isDisabledValue(routing)) return false;
  if (isEnabledValue(portal) || isEnabledValue(routing)) return true;
  if (isPilotTestModeEnabled()) return true;
  return true;
}

/** Supervisor/dispatcher call transfer coordination (notification-only MVP). */
export function isCallControlEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_CALL_CONTROL");
}

/** Real-time call control via API Gateway WebSocket (requires NEXT_PUBLIC_WEBSOCKET_URL). */
export function isCallControlWebSocketEnabled(): boolean {
  if (typeof process === "undefined") return false;
  if (!isCallControlEnabled()) return false;
  if (!isEnabledValue(NEXT_PUBLIC_FLAG_VALUES.NEXT_PUBLIC_ENABLE_CALL_CONTROL_WS) && !isPilotTestModeEnabled()) {
    return false;
  }
  const url = NEXT_PUBLIC_FLAG_VALUES.NEXT_PUBLIC_WEBSOCKET_URL?.trim();
  return Boolean(url);
}

/**
 * Edge middleware calls the API preflight before protected HTML routes. Requires API
 * `NETWORK_ACCESS_ENFORCEMENT` when agencies use IP/time policies. Off by default.
 */
export function isNetworkAccessGateEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_NETWORK_ACCESS_GATE");
}

/** Network access policy admin UI (IP allowlist + shift hours). */
export function isNetworkAccessSettingsUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_NETWORK_ACCESS");
}

/** Venue intelligence + facility camera routing UI surfaces. */
export function isVenueIntelligenceUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_VENUE_INTELLIGENCE");
}

/** QR location registry admin (campus + venue scan points). */
export function isLocationsQrAdminEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_LOCATIONS_QR_ADMIN");
}

/** Campus and venue customer onboarding intake + checklist. */
export function isVerticalOnboardingEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_VERTICAL_ONBOARDING");
}

/** Channel / talk group monitoring (must match API ENABLE_CHANNEL_MONITORING — default off). */
export function isChannelMonitoringEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_CHANNEL_MONITORING");
}

/** NexCort Admin Leads CRM inbox (Contact Sales). Default on when unset. */
export function isSalesLeadsUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_SALES_LEADS");
}

/** Support form panel + NexCort Admin ticket board. Default on when unset. */
export function isSupportFormUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_SUPPORT_FORM");
}

/** NexCort Admin PSAP Prospect CRM (national outbound outreach). Default on when unset. */
export function isPsapProspectsUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_PSAP_PROSPECTS");
}

/** NexCort Admin Hiring ATS (careers applications). Default on when unset. */
export function isHiringUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_HIRING");
}

/** Campus Clery ASR workspace (manual entry, CSV import, report). Default on when unset. */
export function isCampusCleryEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_CAMPUS_CLERY");
}

/**
 * Statutory Clery Act compliance module (review queue, Daily Crime Log, ASR engine, CSA registry).
 * Default on when unset. Distinct from the legacy ASR tally workspace.
 */
export function isCleryModuleEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_CLERY_MODULE");
}

/** Campus EAP / building checklist library. Default on when unset. */
export function isCampusEapEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_CAMPUS_EAP");
}

/** Cognito Hosted UI SSO (Shibboleth / Azure AD / Duo). Default on when unset; button hidden without a Cognito domain. */
export function isHostedUiSsoEnabled(): boolean {
  if (!envFlag("NEXT_PUBLIC_ENABLE_HOSTED_UI_SSO")) return false;
  const domain =
    process.env.NEXT_PUBLIC_COGNITO_DOMAIN?.trim() || process.env.COGNITO_DOMAIN?.trim();
  return Boolean(domain);
}

/** Inside iQ marketing lead popup (marketing site). Default on when unset. */
export function isInsideTheCortexEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_INSIDE_THE_CORTEX");
}

/** Grant Success Program tab on Platform Ops → Grants (AI grant package generator). Default on when unset. */
export function isGrantSuccessProgramUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_GRANT_SUCCESS_PROGRAM");
}

/** Venue/campus QR location map panel. Default on when unset. */
export function isLocationMapEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_LOCATION_MAP");
}

/** Dispatcher hospital overlay (Places V2 SearchNearby). Default on when unset. */
export function isMapHospitalsEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_MAP_HOSPITALS");
}

/** Dispatcher schools/campuses overlay (Places V2 SearchNearby). Default on when unset. */
export function isMapEducationEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_MAP_EDUCATION");
}

/** GIS Intelligence (admin discover/approve + ops map layers). Default on when unset. */
export function isGisEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_GIS");
}

/** NexCort Admin national cross-agency deployments map. Default on when unset. */
export function isDeploymentsMapEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_DEPLOYMENTS_MAP");
}

/** Venue Operational Awareness workspace (split area/facility maps). Default on when unset. */
export function isVenueOperationalAwarenessEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_VENUE_OPERATIONAL_AWARENESS");
}

/** Campus 3D OSM building map on the safety console. Default on when unset. */
export function isCampusOperationalMapEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_CAMPUS_OPERATIONAL_MAP");
}

/** Campus Blue-Light Connect panel on the campus safety console. Default on when unset. */
export function isCampusBlueLightEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_CAMPUS_BLUE_LIGHT");
}

/**
 * Response Continuity System (RCS) — dispatcher/supervisor call continuity monitoring
 * (audio dropout + silence detection, unit position tracking, supervisor silent-monitor
 * and override, closure reporting). $3500/mo agency add-on (`rcs.module`) gates billing
 * eligibility server-side; this flag only controls whether the UI surface renders.
 * Default on when unset.
 */
export function isRcsEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_RCS");
}

/** Automated monthly invoices (RC admin + agency portal). Default on when unset. */
export function isAutomatedInvoicesEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_AUTOMATED_INVOICES");
}

/** Google Nest camera connect on dispatcher Media + admin integrations. Default on when unset. */
export function isConnectNestEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_CONNECT_NEST");
}

/** Wyze homeowner camera connect (consent-based emergency sharing). Default on when unset. */
export function isConnectWyzeEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_CONNECT_WYZE");
}

/** Milestone XProtect via on-prem Bridge Protocol. Default on when unset. */
export function isMilestoneXprotectEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_MILESTONE_XPROTECT");
}

/** NexCort Admin NexiQ sales intelligence (procurement signals). Default on when unset. */
export function isRapidIqUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_RAPID_IQ");
}

/** @deprecated Prefer isRapidIqUiEnabled — alias for web NexiQ rename. */
export const isNexiQUiEnabled = isRapidIqUiEnabled;

/** Civic-IQ → Claude NexiQ Signals panel on /rc-admin/rapid-iq. Default on when unset. */
export function isNexiqSignalsUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_NEXIQ_SIGNALS");
}

/** NexCort Admin NexiQ Signal Intelligence Pipeline. Default on when unset. */
export function isRapidIqPipelineUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_RAPID_IQ_PIPELINE");
}

/** @deprecated Prefer isRapidIqPipelineUiEnabled — alias for web NexiQ rename. */
export const isNexiQPipelineUiEnabled = isRapidIqPipelineUiEnabled;

/** NexiQ Opportunity Intelligence (OpenAI). Default on when unset. */
export function isRapidIqIntelUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_RAPID_IQ_INTEL");
}

/** @deprecated Prefer isRapidIqIntelUiEnabled — alias for web NexiQ rename. */
export const isNexiQIntelUiEnabled = isRapidIqIntelUiEnabled;

/** NexiQ Intelligence Pipeline (source registry / coverage) — default ON when unset. */
export function isNexiqIntelUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_NEXIQ_INTEL");
}

/** NexCort Admin NexiQ sales automation (campaign drafts + Outlook send after approval). Default on when unset. */
export function isSalesAutomationUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_SALES_AUTOMATION");
}

/** Sales Portal Tools (email composer + call coach). Default on when unset. */
export function isSalesToolsUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_SALES_TOOLS");
}

/** NexCort Admin conference tracker (weekly website refresh). Default on when unset. */
export function isConferencesUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_CONFERENCES");
}

/** NexCort Admin Contacts address book. Default on when unset. */
export function isContactsModuleUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_CONTACTS_MODULE");
}

/** Venue/campus → 911 Escalation Bridge. Default on when unset. */
export function isEscalationUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_ESCALATION");
}

/** AI Report Writer / NIBRS / RMS push / pre-call context. Default ON when unset. */
export function isRmsUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_RMS");
}

/** Transit ONVIF/RTSP registry + Nest cameras (campus/venue parity). Default on when unset. */
export function isTransitCamerasUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_TRANSIT_CAMERAS");
}

/** NexiQ Video — agency-owned camera wall / VMS. Default on when unset. Distinct from NexCort Vision. */
export function isRcVideoEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_RC_VIDEO");
}

/**
 * Campus / venue / transit Staff Guide (knowledge base + unlimited training).
 * Distinct from the 911 Help tab. Default on when unset.
 */
export function isStaffGuideEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_STAFF_GUIDE");
}

/** NexCortiQ Loadout — API provisioning, usage metering, and invoicing engine. Default on when unset. */
export function isLoadoutEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_LOADOUT");
}

/** Agency AI feature gate (admin toggle + per-component UX). Default on when unset. */
export function isAiFeatureGateEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_AI_FEATURE_GATE");
}

/**
 * Client content-protection (watermark, copy/print deterrents, demo mode).
 * Default on when unset. Scope to sales/enablement — never wrap live dispatch.
 */
export function isContentProtectionEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_CONTENT_PROTECTION");
}

/** NexCortiQ Loadout — agency-facing portal (dashboard, catalog, invoices, API keys). Default on when unset. */
export function isLoadoutPortalEnabled(): boolean {
  return isLoadoutEnabled() && envFlag("NEXT_PUBLIC_ENABLE_LOADOUT_PORTAL");
}

/** Live Incident Intelligence 2×2 panel on the dispatch console. Default on when unset. */
export function isIncidentIntelligenceEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_INCIDENT_INTELLIGENCE");
}

/** iQ Responder field dashboard (`/responder/*`). Default on when unset. */
export function isIqResponderEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_IQ_RESPONDER");
}

/**
 * Growth Command Center — Marketing Dashboard section in the RC Admin / Sales Contractor nav.
 * Includes Marketing Overview, Campaign Manager, Lead Intelligence, and shell pages.
 * Default on when unset (operational feature surface).
 */
export function isMarketingDashboardEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_MARKETING_DASHBOARD");
}

/**
 * Live Assist — manufacturer-agnostic body-worn camera monitoring and officer coaching.
 * Sub-feature of NexCort Vision. Default on when unset.
 * Env: NEXT_PUBLIC_ENABLE_LIVE_ASSIST
 */
export function isLiveAssistEnabled(): boolean {
  return isRapidVisionEnabled() && envFlag("NEXT_PUBLIC_ENABLE_LIVE_ASSIST");
}

/**
 * Agency self-serve feature add-ons (`/{jurisdiction}/admin/add-ons`) — per-tenant
 * entitlement toggles for agencyadmin / agencyit, scoped to their own agency.
 * Default on when unset.
 */
export function isAgencyAddonsUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_AGENCY_ADDONS");
}

/**
 * NexCort iQ Translate — Enterprise ASL (Sign-Speak + Sorenson VRI gateway).
 * Operational UI surface defaults ON when env var is unset; backend tenant
 * policy & automated ASL approvals stay fail-closed in DynamoDB/Lambda.
 */
export function isAslTranslationUiEnabled(): boolean {
  return envFlag("NEXT_PUBLIC_ENABLE_ASL_TRANSLATION");
}
