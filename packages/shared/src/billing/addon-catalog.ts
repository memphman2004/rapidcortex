import { type AddonDefinition, type AddonKey, type CommercialPlanLabel } from "./addon-types.js";

type CatalogSeed = Omit<AddonDefinition, "includedInPlans">;

function withLegacyIncludedInPlans(def: CatalogSeed): AddonDefinition {
  return { ...def, includedInPlans: def.planAvailability };
}

const professionalPlus: CommercialPlanLabel[] = ["professional", "command", "enterprise"];
const commandPlus: CommercialPlanLabel[] = ["command", "enterprise"];
const enterpriseOnly: CommercialPlanLabel[] = ["enterprise"];
const allPlans: CommercialPlanLabel[] = ["essential", "professional", "command", "enterprise"];

export const ADDON_CATALOG: AddonDefinition[] = [
  // CAD Integration
  withLegacyIncludedInPlans({
    key: "cad.discovery",
    name: "CAD Discovery Workshop",
    category: "CAD Integration",
    description:
      "Scoped workshop to map CAD vendor, API availability, field mapping, and integration path. Standard list from master guide.",
    billingType: "one_time",
    monthlyPrice: 0,
    oneTimePrice: 10000,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "cad.vendor_coordination",
    name: "CAD Vendor Coordination",
    category: "CAD Integration",
    description:
      "NexCort iQ-led coordination with agency CAD vendor for API access and sandbox setup. Standard list.",
    billingType: "one_time",
    monthlyPrice: 0,
    oneTimePrice: 11000,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "cad.readonly",
    name: "CAD Read-Only Integration",
    category: "CAD Integration",
    description:
      "One-way read integration from agency CAD into NexCort iQ context panel. No write-back.",
    billingType: "one_time",
    monthlyPrice: 0,
    oneTimePrice: 18500,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "cad.writeback_assisted",
    name: "CAD Assisted Write-Back",
    category: "CAD Integration",
    description:
      "One-click transfer to CAD with dispatcher review and approval before submit.",
    billingType: "one_time",
    monthlyPrice: 0,
    oneTimePrice: 28500,
    planAvailability: commandPlus,
    featureFlag: "cad_writeback",
  }),
  withLegacyIncludedInPlans({
    key: "cad.writeback_automated",
    name: "CAD Automated Write-Back",
    category: "CAD Integration",
    description:
      "Full bidirectional sync between NexCort iQ and CAD with automated field mapping.",
    billingType: "one_time",
    monthlyPrice: 0,
    oneTimePrice: 58000,
    planAvailability: enterpriseOnly,
    featureFlag: "cad_writeback",
  }),
  withLegacyIncludedInPlans({
    key: "cad.writeback_assisted.tier1",
    name: "CAD Assisted Write-Back - T1 Micro",
    category: "CAD Integration",
    description:
      "Tiered assisted CAD write-back — complexity Tier 1 (Simple). Human-reviewed, fail-closed.",
    billingType: "one_time",
    monthlyPrice: 0,
    oneTimePrice: 28500,
    planAvailability: commandPlus,
    featureFlag: "cad_writeback",
  }),
  withLegacyIncludedInPlans({
    key: "cad.writeback_assisted.tier2",
    name: "CAD Assisted Write-Back - T2 Small",
    category: "CAD Integration",
    description:
      "Tiered assisted CAD write-back — complexity Tier 2 (Standard). Human-reviewed, fail-closed.",
    billingType: "one_time",
    monthlyPrice: 0,
    oneTimePrice: 34250,
    planAvailability: commandPlus,
    featureFlag: "cad_writeback",
  }),
  withLegacyIncludedInPlans({
    key: "cad.writeback_assisted.tier3",
    name: "CAD Assisted Write-Back - T3 Medium",
    category: "CAD Integration",
    description:
      "Tiered assisted CAD write-back — complexity Tier 3 (Complex). Human-reviewed, fail-closed.",
    billingType: "one_time",
    monthlyPrice: 0,
    oneTimePrice: 44000,
    planAvailability: commandPlus,
    featureFlag: "cad_writeback",
  }),
  withLegacyIncludedInPlans({
    key: "cad.writeback_assisted.tier4",
    name: "CAD Assisted Write-Back - T4 Large",
    category: "CAD Integration",
    description:
      "Tiered assisted CAD write-back — complexity Tier 4 (Advanced). Human-reviewed, fail-closed.",
    billingType: "one_time",
    monthlyPrice: 0,
    oneTimePrice: 51600,
    planAvailability: commandPlus,
    featureFlag: "cad_writeback",
  }),
  withLegacyIncludedInPlans({
    key: "cad.writeback_automated.tier1",
    name: "CAD Automated Write-Back - T1 Micro",
    category: "CAD Integration",
    description:
      "Tiered automated CAD write-back — complexity Tier 1 (Simple). Fail-closed; requires write-back addendum.",
    billingType: "one_time",
    monthlyPrice: 0,
    oneTimePrice: 46000,
    planAvailability: enterpriseOnly,
    featureFlag: "cad_writeback",
  }),
  withLegacyIncludedInPlans({
    key: "cad.writeback_automated.tier2",
    name: "CAD Automated Write-Back - T2 Small",
    category: "CAD Integration",
    description:
      "Tiered automated CAD write-back — complexity Tier 2 (Standard). Fail-closed; requires write-back addendum.",
    billingType: "one_time",
    monthlyPrice: 0,
    oneTimePrice: 58000,
    planAvailability: enterpriseOnly,
    featureFlag: "cad_writeback",
  }),
  withLegacyIncludedInPlans({
    key: "cad.writeback_automated.tier3",
    name: "CAD Automated Write-Back - T3 Medium",
    category: "CAD Integration",
    description:
      "Tiered automated CAD write-back — complexity Tier 3 (Complex). Fail-closed; requires write-back addendum.",
    billingType: "one_time",
    monthlyPrice: 0,
    oneTimePrice: 67000,
    planAvailability: enterpriseOnly,
    featureFlag: "cad_writeback",
  }),
  withLegacyIncludedInPlans({
    key: "cad.writeback_automated.tier4",
    name: "CAD Automated Write-Back - T4 Advanced",
    category: "CAD Integration",
    description:
      "Tiered automated CAD write-back — complexity Tier 4 (Advanced). Fail-closed; requires write-back addendum.",
    billingType: "one_time",
    monthlyPrice: 0,
    oneTimePrice: 74000,
    planAvailability: enterpriseOnly,
    featureFlag: "cad_writeback",
  }),
  withLegacyIncludedInPlans({
    key: "cad.sandbox_testing",
    name: "CAD Sandbox Testing Package",
    category: "CAD Integration",
    description:
      "Isolated test environment with CAD vendor for integration validation before go-live.",
    billingType: "one_time",
    monthlyPrice: 0,
    oneTimePrice: 6000,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "cad.field_mapping",
    name: "CAD Field Mapping Document",
    category: "CAD Integration",
    description:
      "Formal field mapping specification between NexCort iQ and agency CAD data model.",
    billingType: "one_time",
    monthlyPrice: 0,
    oneTimePrice: 7500,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "cad.audit_logging",
    name: "CAD Integration Audit Logging",
    category: "CAD Integration",
    description:
      "Enhanced audit trail for all CAD read/write events, approvals, and rejections.",
    billingType: "one_time",
    monthlyPrice: 0,
    oneTimePrice: 10000,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "cad.rollback_planning",
    name: "CAD Rollback & Failover Planning",
    category: "CAD Integration",
    description:
      "Documented rollback procedures and failover testing for CAD integration resilience.",
    billingType: "one_time",
    monthlyPrice: 0,
    oneTimePrice: 10000,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "cad.connector",
    name: "Multi-CAD Connector",
    category: "CAD Integration",
    description:
      "Connect multiple CAD systems under a single agency tenant with unified incident intelligence.",
    billingType: "monthly",
    monthlyPrice: 3500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
    featureFlag: "cadConnector",
  }),
  withLegacyIncludedInPlans({
    key: "cad.additional_connector",
    name: "Additional CAD Vendor Connector",
    category: "CAD Integration",
    description:
      "Custom connector for a second or additional CAD vendor not included in base integration.",
    billingType: "one_time",
    monthlyPrice: 0,
    oneTimePrice: 15000,
    planAvailability: enterpriseOnly,
  }),
  withLegacyIncludedInPlans({
    key: "cad.unit_overlays_avl",
    name: "Map Unit Overlays (AVL)",
    category: "CAD Integration",
    description:
      "Real-time apparatus position markers on operational maps from the CAD/AVL feed, showing unit status, distance, and ETA.",
    billingType: "monthly",
    monthlyPrice: 500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),

  // AI / Call Intelligence
  withLegacyIncludedInPlans({
    key: "ai.triage.basic",
    name: "Advanced AI Triage - Basic",
    category: "AI / Call Intelligence",
    description: "5-10 custom triage rules across core emergency types.",
    billingType: "monthly",
    monthlyPrice: 2500,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "ai.triage.standard",
    name: "Advanced AI Triage - Standard",
    category: "AI / Call Intelligence",
    description:
      "10-25 rules across 3-5 emergency types with enhanced confidence scoring.",
    billingType: "monthly",
    monthlyPrice: 5000,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "ai.triage.premium",
    name: "Advanced AI Triage - Premium",
    category: "AI / Call Intelligence",
    description:
      "25+ rules across all emergency types with full dispatcher recommendation engine.",
    billingType: "monthly",
    monthlyPrice: 7500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "ai.model_redundancy.secondary",
    name: "Secondary AI Model Review",
    category: "AI / Call Intelligence",
    description:
      "Second AI model validates primary triage output for higher-confidence decisions.",
    billingType: "monthly",
    monthlyPrice: 2000,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "ai.model_redundancy.tertiary",
    name: "Tertiary AI Model Fallback",
    category: "AI / Call Intelligence",
    description:
      "Third-model fallback path for when primary and secondary models diverge.",
    billingType: "monthly",
    monthlyPrice: 2000,
    oneTimePrice: 0,
    planAvailability: enterpriseOnly,
  }),
  withLegacyIncludedInPlans({
    key: "ai.confidence.basic",
    name: "AI Confidence Scoring - Basic",
    category: "AI / Call Intelligence",
    description:
      "Single-factor confidence score displayed on AI triage output.",
    billingType: "monthly",
    monthlyPrice: 1500,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "ai.confidence.premium",
    name: "AI Confidence Scoring - Premium",
    category: "AI / Call Intelligence",
    description:
      "Multi-factor weighted confidence scoring with explainability panel.",
    billingType: "monthly",
    monthlyPrice: 5000,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "ai.summarization.basic",
    name: "AI Incident Summarization - Basic",
    category: "AI / Call Intelligence",
    description: "AI-generated incident summaries for calls under 5K/month.",
    billingType: "monthly",
    monthlyPrice: 1500,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "ai.summarization.standard",
    name: "AI Incident Summarization - Standard",
    category: "AI / Call Intelligence",
    description: "AI-generated incident summaries for 5K-20K calls/month.",
    billingType: "monthly",
    monthlyPrice: 3500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "ai.summarization.premium",
    name: "AI Incident Summarization - Premium",
    category: "AI / Call Intelligence",
    description: "AI-generated incident summaries for 20K+ calls/month.",
    billingType: "monthly",
    monthlyPrice: 5000,
    oneTimePrice: 0,
    planAvailability: enterpriseOnly,
  }),
  withLegacyIncludedInPlans({
    key: "ai.custom_prompts",
    name: "Custom Agency AI Prompts & Playbooks",
    category: "AI / Call Intelligence",
    description:
      "Agency-specific custom prompts, playbooks, and emergency-type workflow tuning.",
    billingType: "one_time",
    monthlyPrice: 0,
    oneTimePrice: 10000,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "ai.pir_package",
    name: "AI Post-Incident Review Package",
    category: "AI / Call Intelligence",
    description:
      "AI-assisted post-incident review with trend surfacing and supervisor summary.",
    billingType: "monthly",
    monthlyPrice: 2500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "ai.qa_scoring",
    name: "AI QA Scoring Model",
    category: "AI / Call Intelligence",
    description:
      "AI-assisted quality scoring applied to dispatcher call reviews and QA workflows.",
    billingType: "monthly",
    monthlyPrice: 2500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),

  // Transcription & Translation
  withLegacyIncludedInPlans({
    key: "transcription.enhanced.tier1",
    name: "Enhanced Transcription - Tier 1",
    category: "Transcription & Translation",
    description: "Enhanced accuracy transcription for under 5K calls/month.",
    billingType: "monthly",
    monthlyPrice: 1500,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "transcription.enhanced.tier2",
    name: "Enhanced Transcription - Tier 2",
    category: "Transcription & Translation",
    description: "Enhanced accuracy transcription for 5K-15K calls/month.",
    billingType: "monthly",
    monthlyPrice: 3000,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "transcription.enhanced.tier3",
    name: "Enhanced Transcription - Tier 3",
    category: "Transcription & Translation",
    description: "Enhanced accuracy transcription for 15K+ calls/month.",
    billingType: "monthly",
    monthlyPrice: 5000,
    oneTimePrice: 0,
    planAvailability: enterpriseOnly,
  }),
  withLegacyIncludedInPlans({
    key: "transcription.diarization.tier1",
    name: "Speaker Separation (Diarization) - Tier 1",
    category: "Transcription & Translation",
    description: "Identify and label individual speakers for under 5K calls/month.",
    billingType: "monthly",
    monthlyPrice: 1000,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "transcription.diarization.tier2",
    name: "Speaker Separation (Diarization) - Tier 2",
    category: "Transcription & Translation",
    description: "Speaker separation for 5K-15K calls/month.",
    billingType: "monthly",
    monthlyPrice: 2500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "transcription.diarization.tier3",
    name: "Speaker Separation (Diarization) - Tier 3",
    category: "Transcription & Translation",
    description: "Speaker separation for 15K+ calls/month.",
    billingType: "monthly",
    monthlyPrice: 4000,
    oneTimePrice: 0,
    planAvailability: enterpriseOnly,
  }),
  withLegacyIncludedInPlans({
    key: "translation.live.tier1",
    name: "Live Translation - Tier 1",
    category: "Transcription & Translation",
    description:
      "Live translation for 2-3 languages, under 2K translations/month.",
    billingType: "monthly",
    monthlyPrice: 2500,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "translation.live.tier2",
    name: "Live Translation - Tier 2",
    category: "Transcription & Translation",
    description: "Live translation for 4-6 languages, 2K-5K translations/month.",
    billingType: "monthly",
    monthlyPrice: 5500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "translation.live.tier3",
    name: "Live Translation - Tier 3",
    category: "Transcription & Translation",
    description:
      "Live translation for 7-10 languages, 5K-10K translations/month.",
    billingType: "monthly",
    monthlyPrice: 8000,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "translation.live.tier4",
    name: "Live Translation - Tier 4",
    category: "Transcription & Translation",
    description:
      "Live translation for 10+ languages, 10K+ translations/month.",
    billingType: "monthly",
    monthlyPrice: 10000,
    oneTimePrice: 0,
    planAvailability: enterpriseOnly,
  }),
  withLegacyIncludedInPlans({
    key: "rc.translate",
    name: "Translate",
    category: "Transcription & Translation",
    description:
      "Bidirectional real-time AI voice translation for field officers. 40+ languages.",
    billingType: "monthly",
    monthlyPrice: 5000,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
    featureFlag: "rc_translate",
  }),
  withLegacyIncludedInPlans({
    key: "rc.translate.venue",
    name: "Translate — Venue",
    category: "Transcription & Translation",
    description: "Real-time AI translation for venue staff and guest communications.",
    billingType: "monthly",
    monthlyPrice: 2500,
    oneTimePrice: 0,
    // Core Venue field tool (mobile + console) — included on every commercial plan.
    planAvailability: allPlans,
    featureFlag: "rc_translate",
    verticalRequired: "venue",
  }),
  withLegacyIncludedInPlans({
    key: "rc.translate.campus",
    name: "Translate — Campus",
    category: "Transcription & Translation",
    description: "Real-time AI translation for campus safety officers and counselors.",
    billingType: "monthly",
    monthlyPrice: 2000,
    oneTimePrice: 0,
    // Core Campus field tool (mobile + console) — included on every commercial plan.
    planAvailability: allPlans,
    featureFlag: "rc_translate",
    verticalRequired: "campus",
  }),
  withLegacyIncludedInPlans({
    key: "rc.translate.hospital",
    name: "Translate — Clinical",
    category: "Transcription & Translation",
    description:
      "HIPAA-aware real-time translation for patient-provider communication. 40+ languages.",
    billingType: "monthly",
    monthlyPrice: 7500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
    featureFlag: "rc_translate",
    verticalRequired: "hospital",
  }),
  withLegacyIncludedInPlans({
    key: "translation.text_to_voice",
    name: "Text-to-Voice Support",
    category: "Transcription & Translation",
    description:
      "Convert translated text back to voice for caller confirmation and dispatcher playback.",
    billingType: "monthly",
    monthlyPrice: 1500,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "translation.custom_language",
    name: "Custom Language Package",
    category: "Transcription & Translation",
    description:
      "Support for rare, regional, or custom languages beyond the standard 40+ language set. Priced per language.",
    billingType: "monthly",
    monthlyPrice: 1000,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "translation.audit_trail",
    name: "Translation Audit Trail",
    category: "Transcription & Translation",
    description:
      "Immutable log of all translation events with source text, output, confidence, and timestamp.",
    billingType: "monthly",
    monthlyPrice: 1000,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),

  // Caller Media — Pre-Arrival iQ Pro is the umbrella SKU; SMS-link / text-only remain a la carte precursors.
  withLegacyIncludedInPlans({
    key: "caller_media.pre_arrival_iq",
    name: "Pre-Arrival iQ Pro",
    category: "Caller Media",
    description:
      "Umbrella Caller Media B.5 SKU: Response iQ caller guidance (SOP hierarchy + stay-on-line), protocol reconciliation on CAD nature change, and ETA SMS while units respond. Photo/video volume SKUs stack on top for high media volume.",
    billingType: "monthly",
    monthlyPrice: 4500,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "caller_media.sms_link",
    name: "Caller SMS Link Generation (a la carte)",
    category: "Caller Media",
    description:
      "A la carte precursor: send callers a secure, expiring SMS link to submit photos or start media sessions. Prefer Pre-Arrival iQ Pro when purchasing the full B.5 guidance + ETA suite.",
    billingType: "monthly",
    monthlyPrice: 1500,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "caller_media.text_conversation",
    name: "Text-Only Emergency Conversation (a la carte)",
    category: "Caller Media",
    description:
      "A la carte precursor: secure text chat for callers who cannot speak safely (Silent Text). 300-1K conversations/month. Prefer Pre-Arrival iQ Pro for guidance + ETA; keep this SKU when text chat is purchased alone.",
    billingType: "monthly",
    monthlyPrice: 2000,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "caller_media.photo.basic",
    name: "Caller Photo Upload - Basic",
    category: "Caller Media",
    description:
      "Under 500 photos/month, 5MB max, 30-day retention. Stacks on Pre-Arrival iQ Pro for agencies that need photo volume beyond the base suite.",
    billingType: "monthly",
    monthlyPrice: 1000,
    oneTimePrice: 0,
    planAvailability: allPlans,
  }),
  withLegacyIncludedInPlans({
    key: "caller_media.photo.standard",
    name: "Caller Photo Upload - Standard",
    category: "Caller Media",
    description: "500-2K photos/month, 10MB max, 90-day retention.",
    billingType: "monthly",
    monthlyPrice: 2000,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "caller_media.photo.premium",
    name: "Caller Photo Upload - Premium",
    category: "Caller Media",
    description: "2K+ photos/month, 25MB max, 1-year retention.",
    billingType: "monthly",
    monthlyPrice: 3500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "caller_media.video.basic",
    name: "Caller Video Upload - Basic",
    category: "Caller Media",
    description: "Under 200 videos/month, 50MB max, 30-day retention.",
    billingType: "monthly",
    monthlyPrice: 2500,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "caller_media.video.standard",
    name: "Caller Video Upload - Standard",
    category: "Caller Media",
    description: "200-750 videos/month, 100MB max, 90-day retention.",
    billingType: "monthly",
    monthlyPrice: 5000,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "caller_media.video.premium",
    name: "Caller Video Upload - Premium",
    category: "Caller Media",
    description: "750+ videos/month, 250MB max, 1-year retention.",
    billingType: "monthly",
    monthlyPrice: 8500,
    oneTimePrice: 0,
    planAvailability: enterpriseOnly,
  }),
  withLegacyIncludedInPlans({
    key: "caller_media.live_stream.basic",
    name: "Live Caller Video Streaming - Basic",
    category: "Caller Media",
    description:
      "Up to 100 concurrent streams at 720p via Kinesis Video Streams.",
    billingType: "monthly",
    monthlyPrice: 5000,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
    featureFlag: "live_video",
  }),
  withLegacyIncludedInPlans({
    key: "caller_media.live_stream.standard",
    name: "Live Caller Video Streaming - Standard",
    category: "Caller Media",
    description: "100-300 concurrent streams at 1080p.",
    billingType: "monthly",
    monthlyPrice: 10000,
    oneTimePrice: 0,
    planAvailability: commandPlus,
    featureFlag: "live_video",
  }),
  withLegacyIncludedInPlans({
    key: "caller_media.live_stream.premium",
    name: "Live Caller Video Streaming - Premium",
    category: "Caller Media",
    description: "300-500 concurrent streams at 1080p.",
    billingType: "monthly",
    monthlyPrice: 15000,
    oneTimePrice: 0,
    planAvailability: enterpriseOnly,
    featureFlag: "live_video",
  }),
  withLegacyIncludedInPlans({
    key: "caller_media.live_stream.enterprise",
    name: "Live Caller Video Streaming - Enterprise",
    category: "Caller Media",
    description:
      "500+ concurrent streams with 4K option and dedicated KVS channel allocation.",
    billingType: "monthly",
    monthlyPrice: 20000,
    oneTimePrice: 0,
    planAvailability: enterpriseOnly,
    featureFlag: "live_video",
  }),
  withLegacyIncludedInPlans({
    key: "caller_media.video_assist",
    name: "Video Assist (SMS P2P)",
    category: "Caller Media",
    description:
      "Standalone SMS → browser P2P WebRTC share: caller opens a link, consents, and streams camera to the dispatcher. Distinct from KVS Live Video recording.",
    billingType: "monthly",
    monthlyPrice: 2500,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
    featureFlag: "video_assist",
  }),
  withLegacyIncludedInPlans({
    key: "caller_media.live_video_kvs",
    name: "Live Video (KVS)",
    category: "Caller Media",
    description:
      "Standalone Caller Mobile live video over Amazon KVS WebRTC with optional storage attach and GetClip export. Product path distinct from Video Assist P2P.",
    billingType: "monthly",
    monthlyPrice: 5000,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
    featureFlag: "live_video",
  }),
  withLegacyIncludedInPlans({
    key: "caller_media.media_audit_trail",
    name: "Media Audit Trail",
    category: "Caller Media",
    description:
      "Append-only log of all media access, download, and expiration events.",
    billingType: "monthly",
    monthlyPrice: 1500,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "caller_media.evidence_retention",
    name: "Evidence Retention Controls",
    category: "Caller Media",
    description:
      "Extended configurable retention policies for evidentiary media with legal hold support.",
    billingType: "monthly",
    monthlyPrice: 2500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "caller_media.redaction",
    name: "Media Redaction Workflow",
    category: "Caller Media",
    description:
      "Dispatcher and supervisor tools to redact faces, plates, and PII from stored media before export.",
    billingType: "monthly",
    monthlyPrice: 5000,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "caller_media.livelocation_sms_link",
    name: "LiveLocation SMS Link",
    category: "Caller Media",
    description:
      "Sends the caller an SMS link that shares live GPS coordinates into the incident record without requiring the caller to describe their location.",
    billingType: "monthly",
    monthlyPrice: 500,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "caller_media.translation_reply",
    name: "Caller Translation Reply",
    category: "Caller Media",
    description:
      "Dispatcher composes a reply in English; the system translates and delivers it to a non-English caller as SMS in their language, logging both versions.",
    billingType: "monthly",
    monthlyPrice: 750,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),

  // Supervisor / QA
  withLegacyIncludedInPlans({
    key: "supervisor_qa.review_tools.basic",
    name: "QA Review Tools - Basic",
    category: "Supervisor / QA",
    description: "Up to 10 reviewers, under 1K reviews/month.",
    billingType: "monthly",
    monthlyPrice: 1500,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "supervisor_qa.review_tools.standard",
    name: "QA Review Tools - Standard",
    category: "Supervisor / QA",
    description: "10-25 reviewers, 1K-3K reviews/month.",
    billingType: "monthly",
    monthlyPrice: 3000,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "supervisor_qa.review_tools.premium",
    name: "QA Review Tools - Premium",
    category: "Supervisor / QA",
    description:
      "25+ reviewers, 3K+ reviews/month with custom rubric support.",
    billingType: "monthly",
    monthlyPrice: 5000,
    oneTimePrice: 0,
    planAvailability: enterpriseOnly,
  }),
  withLegacyIncludedInPlans({
    key: "supervisor_qa.scorecards.basic",
    name: "Dispatcher Scorecards - Basic",
    category: "Supervisor / QA",
    description: "Weekly scorecards for up to 25 dispatchers.",
    billingType: "monthly",
    monthlyPrice: 1000,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "supervisor_qa.scorecards.standard",
    name: "Dispatcher Scorecards - Standard",
    category: "Supervisor / QA",
    description: "Daily scorecards for 25-75 dispatchers.",
    billingType: "monthly",
    monthlyPrice: 2500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "supervisor_qa.scorecards.premium",
    name: "Dispatcher Scorecards - Premium",
    category: "Supervisor / QA",
    description:
      "Real-time scorecards for 75+ dispatchers with trend analysis.",
    billingType: "monthly",
    monthlyPrice: 4000,
    oneTimePrice: 0,
    planAvailability: enterpriseOnly,
  }),
  withLegacyIncludedInPlans({
    key: "supervisor_qa.coaching_notes",
    name: "Coaching Notes",
    category: "Supervisor / QA",
    description:
      "Structured supervisor coaching notes linked to call records and dispatcher profiles.",
    billingType: "monthly",
    monthlyPrice: 1000,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "supervisor_qa.team_dashboards.basic",
    name: "Team Performance Dashboards - Basic",
    category: "Supervisor / QA",
    description: "1-3 dashboards for under 25 dispatchers.",
    billingType: "monthly",
    monthlyPrice: 2000,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "supervisor_qa.team_dashboards.standard",
    name: "Team Performance Dashboards - Standard",
    category: "Supervisor / QA",
    description: "3-8 dashboards for 25-75 dispatchers.",
    billingType: "monthly",
    monthlyPrice: 4500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "supervisor_qa.team_dashboards.premium",
    name: "Team Performance Dashboards - Premium",
    category: "Supervisor / QA",
    description:
      "8+ dashboards for 75+ dispatchers with export and scheduling.",
    billingType: "monthly",
    monthlyPrice: 7500,
    oneTimePrice: 0,
    planAvailability: enterpriseOnly,
  }),
  withLegacyIncludedInPlans({
    key: "supervisor_qa.call_quality_trends",
    name: "Call Quality Trends",
    category: "Supervisor / QA",
    description:
      "Longitudinal call quality trend charts with anomaly flagging and drill-down.",
    billingType: "monthly",
    monthlyPrice: 2000,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "supervisor_qa.custom_rubric",
    name: "Custom QA Scoring Rubric",
    category: "Supervisor / QA",
    description:
      "Bespoke QA rubric built to agency protocols with weighted scoring dimensions.",
    billingType: "one_time",
    monthlyPrice: 0,
    oneTimePrice: 4500,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "supervisor_qa.monthly_analytics_report",
    name: "Monthly QA Analytics Report",
    category: "Supervisor / QA",
    description:
      "Automated monthly QA summary delivered to supervisors and agency admins.",
    billingType: "monthly",
    monthlyPrice: 2500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "supervisor_qa.wellness_flags",
    name: "Dispatcher Wellness Flags",
    category: "Supervisor / QA",
    description:
      "Monitors dispatcher activity patterns for stress and fatigue indicators, surfacing behavioral deviations to supervisors for proactive intervention. Private to supervisors, not visible to peer dispatchers.",
    billingType: "monthly",
    monthlyPrice: 1000,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "supervisor_qa.predictive_staffing",
    name: "Predictive Staffing",
    category: "Supervisor / QA",
    description:
      "Forecasts staffing needs from historical call volume, day-of-week patterns, and seasonal trends, surfacing scheduling recommendations before shortfalls occur.",
    billingType: "monthly",
    monthlyPrice: 1500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "supervisor_qa.channel_monitoring",
    name: "Channel / Talk-Group Monitoring",
    category: "Supervisor / QA",
    description:
      "Integrates radio channel activity into dispatcher situational awareness, surfacing relevant field radio traffic as contextual alerts during active incidents.",
    billingType: "monthly",
    monthlyPrice: 1000,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "supervisor_qa.sent_monitor",
    name: "Sent Monitor (Supervisor)",
    category: "Supervisor / QA",
    description:
      "Supervisor observes a live dispatcher session — audio, screen, and transcript — without dispatcher or caller awareness, with a full audit log of all sessions.",
    billingType: "monthly",
    monthlyPrice: 500,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "supervisor_qa.cad_approval_queue",
    name: "CAD Approval Queue",
    category: "Supervisor / QA",
    description:
      "AI-generated CAD write-back suggestions held in a pending state until a supervisor reviews and approves them before any data enters the record of authority.",
    billingType: "monthly",
    monthlyPrice: 1000,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),

  // Incident Command
  withLegacyIncludedInPlans({
    key: "incident_command.major_incident",
    name: "Major Incident Management",
    category: "Incident Command",
    description:
      "Structured major incident workflows with role assignments, status boards, and escalation paths.",
    billingType: "monthly",
    monthlyPrice: 5000,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "incident_command.command_dashboard",
    name: "Command Dashboard",
    category: "Incident Command",
    description:
      "Real-time command situational awareness dashboard for supervisors and command staff.",
    billingType: "monthly",
    monthlyPrice: 1000,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "incident_command.war_rooms",
    name: "War Rooms",
    category: "Incident Command",
    description:
      "Collaborative virtual incident rooms with shared timeline, notes, and attendee management.",
    billingType: "monthly",
    monthlyPrice: 2500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "incident_command.runbooks",
    name: "Runbooks / Playbooks",
    category: "Incident Command",
    description:
      "Agency-configured runbooks and playbooks surfaced during active incidents.",
    billingType: "monthly",
    monthlyPrice: 2500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "incident_command.timeline",
    name: "Incident Timeline Reconstruction",
    category: "Incident Command",
    description:
      "Full chronological incident timeline with all events, media, and decisions.",
    billingType: "monthly",
    monthlyPrice: 2500,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "incident_command.pir",
    name: "Post-Incident Reviews",
    category: "Incident Command",
    description:
      "Structured post-incident review workflow with findings, action items, and sign-off.",
    billingType: "monthly",
    monthlyPrice: 1500,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "incident_command.stakeholder_status",
    name: "Stakeholder Status Pages",
    category: "Incident Command",
    description:
      "Configurable status pages for real-time incident updates to internal stakeholders and PIO.",
    billingType: "monthly",
    monthlyPrice: 1500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "incident_command.executive_briefing",
    name: "Executive Incident Briefing Module",
    category: "Incident Command",
    description:
      "Auto-generated executive briefing packages with summary, timeline, and action items.",
    billingType: "monthly",
    monthlyPrice: 1500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "incident_command.call_control_transfer",
    name: "Call Control / Transfer",
    category: "Incident Command",
    description:
      "Coordinated call handoff between PSAPs or backup centers. The receiving dispatcher inherits the full session record — no verbal brief needed — and the transfer is logged to both records.",
    billingType: "monthly",
    monthlyPrice: 1500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "incident_command.voice_bridge",
    name: "Voice Bridge",
    category: "Incident Command",
    description:
      "Live translation and text-to-speech integrated into radio channels and multi-agency command bridges, enabling multilingual command coordination.",
    billingType: "monthly",
    monthlyPrice: 2000,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),

  // Reliability / Technical Ops
  withLegacyIncludedInPlans({
    key: "reliability.monitoring_integrations",
    name: "Monitoring Integrations",
    category: "Reliability / Technical Ops",
    description:
      "Connect NexCort iQ operational health to PagerDuty, OpsGenie, Datadog, or custom endpoints.",
    billingType: "monthly",
    monthlyPrice: 2500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "reliability.alert_correlation",
    name: "Alert Correlation",
    category: "Reliability / Technical Ops",
    description:
      "Correlate platform alerts to reduce noise and surface root-cause signals.",
    billingType: "monthly",
    monthlyPrice: 2500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "reliability.escalation_engine",
    name: "Escalation Engine",
    category: "Reliability / Technical Ops",
    description:
      "Configurable escalation rules with time-based promotion and on-call routing.",
    billingType: "monthly",
    monthlyPrice: 2500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "reliability.on_call_routing",
    name: "On-Call Routing",
    category: "Reliability / Technical Ops",
    description:
      "Structured on-call schedules and routing integrated with escalation engine.",
    billingType: "monthly",
    monthlyPrice: 2500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "reliability.slo_dashboards",
    name: "SLO Dashboards",
    category: "Reliability / Technical Ops",
    description:
      "Agency-facing SLO tracking dashboards with error budget burn rate visualization.",
    billingType: "monthly",
    monthlyPrice: 2000,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "reliability.reliability_reporting",
    name: "Reliability Reporting",
    category: "Reliability / Technical Ops",
    description:
      "Monthly reliability reports with uptime, incident count, and MTTR.",
    billingType: "monthly",
    monthlyPrice: 2000,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "reliability.cloudwatch_package",
    name: "CloudWatch Dashboard Package",
    category: "Reliability / Technical Ops",
    description:
      "Pre-built CloudWatch dashboards scoped to agency tenant metrics and alarms.",
    billingType: "one_time",
    monthlyPrice: 0,
    oneTimePrice: 3000,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "reliability.custom_monitoring_connector",
    name: "Agency-Specific Monitoring Connector",
    category: "Reliability / Technical Ops",
    description:
      "Custom connector to agency's existing monitoring stack (SIEM, NOC, etc.).",
    billingType: "one_time",
    monthlyPrice: 0,
    oneTimePrice: 10000,
    planAvailability: enterpriseOnly,
  }),
  withLegacyIncludedInPlans({
    key: "reliability.support_upgrade_247",
    name: "24/7 Incident Support Upgrade",
    category: "Reliability / Technical Ops",
    description:
      "Upgrade to 24/7 incident response SLA with dedicated on-call RC engineer.",
    billingType: "monthly",
    monthlyPrice: 7500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),

  // Hospital / MCI
  withLegacyIncludedInPlans({
    key: "hospital.routing",
    name: "Hospital Routing Module",
    category: "Hospital / MCI",
    description:
      "Hospital divert status, ED routing, trauma bay availability, and staff safety portal.",
    billingType: "monthly",
    monthlyPrice: 4000,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
    verticalRequired: "hospital",
    featureFlag: "hospital_routing",
  }),
  withLegacyIncludedInPlans({
    key: "hospital.mci_routing",
    name: "MCI Routing & Coordination",
    category: "Hospital / MCI",
    description:
      "Mass casualty incident routing, triage coordination, and multi-agency patient tracking.",
    billingType: "monthly",
    monthlyPrice: 6500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
    verticalRequired: "hospital",
    featureFlag: "mci_routing",
  }),
  withLegacyIncludedInPlans({
    key: "hospital.staff_safety",
    name: "Staff Safety Call Tracking",
    category: "Hospital / MCI",
    description:
      "Dedicated staff duress and safety call tracking with escalation and response logging.",
    billingType: "monthly",
    monthlyPrice: 2500,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
    verticalRequired: "hospital",
  }),
  withLegacyIncludedInPlans({
    key: "hospital.patient_tracking",
    name: "Patient Tracking Integration",
    category: "Hospital / MCI",
    description:
      "Real-time patient location and status tracking integrated with hospital systems.",
    billingType: "monthly",
    monthlyPrice: 4500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
    verticalRequired: "hospital",
  }),

  // Response Continuity System
  withLegacyIncludedInPlans({
    key: "rcs.module",
    name: "Response Continuity System (RCS) Module",
    category: "Response Continuity",
    description:
      "Life-safety call persistence: silent monitor queue, unit geofence arrival confirmation, audio sentinel, escalation engine, and closure gate with supervisor override audit.",
    billingType: "monthly",
    monthlyPrice: 3500,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
    featureFlag: "rcs",
  }),

  withLegacyIncludedInPlans({
    key: "call_assist.module",
    name: "NexCort Connect — Non-Emergency AI Call Management",
    category: "NexCort Connect",
    description:
      "AI-assisted non-emergency answering, intake, triage, warm transfer, and supervisor monitor. Emergency 911 handling is never in scope — Safety Engine transfers immediately.",
    billingType: "monthly",
    monthlyPrice: 4500,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
    featureFlag: "callAssist",
  }),
  withLegacyIncludedInPlans({
    key: "call_assist.cad_integration",
    name: "NexCort Connect CAD Push Integration",
    category: "NexCort Connect",
    description:
      "Human-reviewed CAD push via CADProvider (Motorola PremierOne first). Dual fail-closed with platform CAD write-back.",
    billingType: "monthly",
    monthlyPrice: 1500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
    featureFlag: "callAssist",
  }),
  withLegacyIncludedInPlans({
    key: "call_assist.rms_integration",
    name: "NexCort Connect RMS Draft Integration",
    category: "NexCort Connect",
    description: "Human-reviewed RMS report drafts. Live Records filing stays fail-closed until validated.",
    billingType: "monthly",
    monthlyPrice: 1500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
    featureFlag: "callAssist",
  }),
  withLegacyIncludedInPlans({
    key: "call_assist.tty_accommodation",
    name: "NexCort Connect TTY/TDD Routing",
    category: "NexCort Connect",
    description: "TTY/TDD detection from telephony attributes with SMS fallback routing.",
    billingType: "monthly",
    monthlyPrice: 500,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
    featureFlag: "callAssist",
  }),
  withLegacyIncludedInPlans({
    key: "call_assist.external_routing",
    name: "NexCort Connect External Agency Transfer Routing",
    category: "NexCort Connect",
    description: "Warm-transfer to 311, parks, water, and other external agencies with a spoken summary.",
    billingType: "monthly",
    monthlyPrice: 750,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
    featureFlag: "callAssist",
  }),
  withLegacyIncludedInPlans({
    key: "call_assist.demo_runner",
    name: "NexCort Connect Evaluation Demo Runner",
    category: "NexCort Connect",
    description: "Seeded scenario library executed against the live Safety/Triage/Intake pipeline.",
    billingType: "monthly",
    monthlyPrice: 0,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
    featureFlag: "callAssist",
  }),

  withLegacyIncludedInPlans({
    key: "pre_arrival.module",
    name: "Pre-Arrival iQ — Caller Engagement ($3,000/yr)",
    category: "Pre-Arrival iQ",
    description:
      "CAD-event-driven secure SMS session for the 911 caller: responder status, pre-arrival steps, two-way messaging, and media/GPS share. Flat $3,000/agency/year ($250/mo). Includes 50,000 SMS deliveries/year; SMS overage at carrier cost (~$0.01). Onboarding, CAD EventBridge setup, and protocol library customization included.",
    billingType: "monthly",
    monthlyPrice: 250,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),

  withLegacyIncludedInPlans({
    key: "vertical.alerts.module",
    name: "Emergency Alert Broadcast",
    category: "Vertical Operations",
    description:
      "Occupant mass notification from campus, venue, and transit consoles. Delivery is initiated within 3 seconds (web dashboard is sub-3s for open sessions). SMS requires a dedicated short code — not the inbound 10DLC reporting number.",
    billingType: "monthly",
    monthlyPrice: 1500,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
    featureFlag: "verticalAlerts",
  }),
  withLegacyIncludedInPlans({
    key: "vertical.alerts.short_code",
    name: "Emergency Alert Short Code (pass-through)",
    category: "Vertical Operations",
    description:
      "Dedicated short-code pass-through for mass outbound SMS. Procurement typically takes 8–12 weeks. Carrier delivery for 50,000 phones is typically 8–15 minutes — not 3 seconds.",
    billingType: "monthly",
    monthlyPrice: 750,
    oneTimePrice: 0,
    planAvailability: commandPlus,
    featureFlag: "verticalAlerts",
  }),
  withLegacyIncludedInPlans({
    key: "campus.clery.module",
    name: "Clery Act Compliance Module",
    category: "Vertical Operations",
    description:
      "Statutory Clery Act workflow: CSA registry, human classification, Daily Crime Log (2 business days), public crime log, and ASR statistics. Does not constitute legal advice.",
    billingType: "monthly",
    monthlyPrice: 417,
    oneTimePrice: 0,
    planAvailability: commandPlus,
    featureFlag: "cleryModule",
    verticalRequired: "campus",
  }),
  withLegacyIncludedInPlans({
    key: "physical.security.module",
    name: "Physical Security Ingest",
    category: "Vertical Operations",
    description:
      "Fire panel and access-control event ingest. Outbound lock/unlock commands are a separate fail-closed flag and require human approval.",
    billingType: "monthly",
    monthlyPrice: 2500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
    featureFlag: "physicalSecurityIngest",
  }),

  // Platform Security & Administration
  withLegacyIncludedInPlans({
    key: "platform_security.deception_shield",
    name: "Deception Shield",
    category: "Platform Security & Administration",
    description:
      "Defensive security layer using honeypot data fields, synthetic access paths, and instrumented decoy records to detect unauthorized access, credential stuffing, and insider-threat reconnaissance before data exposure occurs.",
    billingType: "monthly",
    monthlyPrice: 2000,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "platform_security.network_access_controls",
    name: "Network Access Controls",
    category: "Platform Security & Administration",
    description:
      "Restrict platform access to approved IP address ranges and time-window gates, configurable per user group. All blocked attempts are logged to the audit trail.",
    billingType: "monthly",
    monthlyPrice: 500,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "platform_security.agency_share",
    name: "Agency Share",
    category: "Platform Security & Administration",
    description:
      "Controlled cross-jurisdiction incident data sharing framework. Bidirectional and consent-based — both agencies must authorize — with scope configurable by incident type and all cross-agency reads logged to both agencies' audit trails.",
    billingType: "monthly",
    monthlyPrice: 1500,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "platform_security.extended_audit_retention",
    name: "Extended Audit Retention",
    category: "Platform Security & Administration",
    description:
      "Extended configurable retention policies beyond the standard plan retention floor, supporting legal hold, state records laws, and grant reporting obligations.",
    billingType: "monthly",
    monthlyPrice: 1000,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "platform_security.api_keys_webhooks",
    name: "API Keys & Webhooks",
    category: "Platform Security & Administration",
    description:
      "Scoped outbound integration credentials for connecting NexCort iQ to external agency systems, plus webhook subscriptions for real-time event delivery.",
    billingType: "monthly",
    monthlyPrice: 500,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),

  // Feature Add-Ons
  withLegacyIncludedInPlans({
    key: "feature_addons.qr_nfc_management",
    name: "QR & NFC Code Management",
    category: "Feature Add-Ons",
    description:
      "Generate unique reporting URLs per location, with downloadable QR codes and NFC tag URLs. Scan and tap counts are tracked separately per code.",
    billingType: "monthly",
    monthlyPrice: 500,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "feature_addons.rc_connect_standard",
    name: "Facility cameras — Standard",
    category: "Feature Add-Ons",
    description:
      "ONVIF/RTSP facility camera pack (up to 10 cameras) for campus/venue/transit registries and video wall tiles. Not Nest/Wyze Connect and not NexCort Vision™ scene AI.",
    billingType: "monthly",
    monthlyPrice: 500,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "feature_addons.rc_connect_professional",
    name: "Facility cameras — Professional",
    category: "Feature Add-Ons",
    description:
      "Multi-zone facility camera pack (up to 50 cameras) for larger sites. Registry + wall routing when an incident is tied to a zone. Distinct from NexCort Vision™ AI.",
    billingType: "monthly",
    monthlyPrice: 1500,
    oneTimePrice: 0,
    planAvailability: commandPlus,
  }),
  withLegacyIncludedInPlans({
    key: "feature_addons.rc_connect_enterprise",
    name: "Facility cameras — Enterprise",
    category: "Feature Add-Ons",
    description:
      "Large multi-site facility camera deployments with dedicated KVS streaming capacity. Distinct from Nest/Wyze Connect and NexCort Vision™ scene AI.",
    billingType: "monthly",
    monthlyPrice: 4000,
    oneTimePrice: 0,
    planAvailability: enterpriseOnly,
  }),
  withLegacyIncludedInPlans({
    key: "feature_addons.grant_success_package",
    name: "Grant Success Package",
    category: "Feature Add-Ons",
    description:
      "Documentation packages, reporting templates, and outcome data exports formatted for PSAP improvement grants and emergency management preparedness funding applications.",
    billingType: "one_time",
    monthlyPrice: 0,
    oneTimePrice: 2500,
    planAvailability: professionalPlus,
  }),
  withLegacyIncludedInPlans({
    key: "vision.iq_vision",
    name: "NexCort Vision™",
    category: "Vision & Cameras",
    description:
      "Scene intelligence over authorized live cameras — observations, LIVE transcripts, and dispatcher review. Standalone from Nest/Wyze Connect and facility camera packs.",
    billingType: "monthly",
    monthlyPrice: 3500,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
    featureFlag: "rapid_vision",
  }),
  withLegacyIncludedInPlans({
    key: "vision.vehicle_connect",
    name: "NexCort Vehicle Connect",
    category: "Vision & Cameras",
    description:
      "Voluntary connected-vehicle public safety network: participant-consented recorded and live camera sharing, agency matching, and responder sharing. Not yet available for purchase; default OFF.",
    billingType: "monthly",
    // Placeholder zeros: pricing is intentionally unset (pricingStatus "unpriced"). Never invoiced.
    monthlyPrice: 0,
    oneTimePrice: 0,
    planAvailability: [],
    featureFlag: "vehicle_connect",
    purchasable: false,
    pricingStatus: "unpriced",
  }),
  withLegacyIncludedInPlans({
    key: "connect.nest",
    name: "Nest Connect",
    category: "Vision & Cameras",
    description:
      "Citizen/agency Google Nest SDM share: OAuth, consent, and live WebRTC into the incident console. Sold separately from Wyze Connect.",
    billingType: "monthly",
    monthlyPrice: 750,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
    featureFlag: "connect_nest",
  }),
  withLegacyIncludedInPlans({
    key: "connect.wyze",
    name: "Wyze Connect",
    category: "Vision & Cameras",
    description:
      "Citizen Wyze camera enroll, consent, and live WebRTC share. Sold separately from Nest Connect. Ring cameras remain suspended.",
    billingType: "monthly",
    monthlyPrice: 750,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
    featureFlag: "connect_wyze",
  }),
  withLegacyIncludedInPlans({
    key: "rc_video.wall",
    name: "NexCort iQ Video Wall",
    category: "Vision & Cameras",
    description:
      "SOC video wall layouts and tile streams for campus, venue, and transit registries (viewer-token / KVS).",
    billingType: "monthly",
    monthlyPrice: 2000,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
    featureFlag: "rc_video",
  }),
  withLegacyIncludedInPlans({
    key: "rc_video.ptz_gateway",
    name: "Video Gateway PTZ / DVR",
    category: "Vision & Cameras",
    description:
      "On-prem video gateway sidecar for live PTZ control and DVR fragment/clip relay (HMAC). Requires agency gateway URL/secret.",
    billingType: "monthly",
    monthlyPrice: 1500,
    oneTimePrice: 5000,
    planAvailability: commandPlus,
    featureFlag: "rc_video",
  }),
  withLegacyIncludedInPlans({
    key: "milestone.xprotect",
    name: "Milestone XProtect Bridge",
    category: "Vision & Cameras",
    description:
      "On-prem Milestone XProtect bridge: camera sync into facility registries and live HLS / KVS viewer-token tickets.",
    billingType: "monthly",
    monthlyPrice: 2500,
    oneTimePrice: 7500,
    planAvailability: commandPlus,
    featureFlag: "milestone_xprotect",
  }),

  // Communications Intelligence
  withLegacyIncludedInPlans({
    key: "comms_intel.context_cards",
    name: "Incident Context Cards",
    category: "Communications Intelligence",
    description:
      "Read-only location and caller context during live 911 calls — prior calls, officer-safety flags, and CAD/Vault data source labels. Included in all plans.",
    billingType: "monthly",
    monthlyPrice: 0,
    oneTimePrice: 0,
    planAvailability: allPlans,
    featureFlag: "context_cards",
  }),
  withLegacyIncludedInPlans({
    key: "comms_intel.command_intelligence",
    name: "Command Intelligence",
    category: "Communications Intelligence",
    description:
      "Communications operations intelligence for supervisors and command staff — call volume, NexCort Connect containment, translation breakdown, repeat locations, and drill-down. Distinct from Incident Command Dashboard.",
    billingType: "monthly",
    monthlyPrice: 1500,
    oneTimePrice: 0,
    planAvailability: professionalPlus,
    featureFlag: "command_intelligence",
  }),
  withLegacyIncludedInPlans({
    key: "comms_intel.nexiq_vault",
    name: "NexiQ Vault",
    category: "Communications Intelligence",
    description:
      "Read-only historical CAD/call-record archive for CAD migrations — ingest prior-system exports, search by address, and enrich Context Cards with all-time location intelligence. No JMS or criminal-history data.",
    billingType: "monthly",
    monthlyPrice: 1200,
    oneTimePrice: 0,
    planAvailability: commandPlus,
    featureFlag: "nexiq_vault",
  }),
];

export function getAddonByKey(key: AddonKey): AddonDefinition {
  const found = ADDON_CATALOG.find((a) => a.key === key);
  if (!found) throw new Error(`Unknown addon key: ${key}`);
  return found;
}

export function isAddonIncludedInPlan(def: AddonDefinition, planLabel: string): boolean {
  const normalized = normalizePlanLabel(planLabel);
  if (!normalized) return false;
  return def.planAvailability.includes(normalized);
}

/** Explicit opt-out of a plan-included SKU (toggle off). Seeded `{ enabled: false }` is not an opt-out. */
export function isAddonOptedOut(state: { enabled?: boolean; disabledAt?: string } | undefined): boolean {
  return Boolean(state && state.enabled === false && state.disabledAt);
}

/** Granted for this tenant: paid-enabled, or plan-included and not opted out. */
export function isAddonActiveForTenant(
  def: AddonDefinition,
  planLabel: string,
  state: { enabled?: boolean; disabledAt?: string } | undefined,
): boolean {
  if (state?.enabled) return true;
  if (isAddonOptedOut(state)) return false;
  return isAddonIncludedInPlan(def, planLabel);
}

export function normalizePlanLabel(plan: string): CommercialPlanLabel | null {
  const p = plan.trim().toLowerCase();
  if (p === "essential" || p === "starter" || p.includes("essential") || p.includes("starter")) {
    return "essential";
  }
  if (p === "command" || p.includes("command")) return "command";
  if (p === "enterprise" || p.includes("enterprise") || p.includes("statewide")) return "enterprise";
  if (p === "professional" || p.includes("professional")) return "professional";
  return null;
}

export function addonCatalogPriceCents(def: AddonDefinition): number {
  if (def.billingType === "one_time") return Math.round(def.oneTimePrice * 100);
  return Math.round(def.monthlyPrice * 100);
}

/** False for entries that are not yet purchasable (unpriced / not released). Default is purchasable. */
export function isAddonPurchasable(def: AddonDefinition): boolean {
  return def.purchasable !== false && def.pricingStatus !== "unpriced";
}
