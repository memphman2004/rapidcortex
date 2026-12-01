import type { SmsProviderMode } from "rapid-cortex-shared";
import { smsProviderModeSchema } from "rapid-cortex-shared";
import { hydrateLambdaEnvFromJson } from "./hydrateLambdaEnv";

hydrateLambdaEnvFromJson();

/** Feature flags default on when unset; pass `defaultWhenUnset: false` to opt out (e.g. CAD write-back). */
function featureEnabled(name: string, defaultWhenUnset = true): boolean {
  const v = process.env[name]?.trim().toLowerCase();
  if (v === "true" || v === "1") return true;
  if (v === "false" || v === "0") return false;
  return defaultWhenUnset;
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

/**
 * SMS_PROVIDER wins when set. Legacy `twilio` / `auto` / `sns` values map to AWS
 * End User Messaging so leftover Lambda env from prior deploys still sends.
 */
function resolveSmsProviderMode(): SmsProviderMode {
  if (process.env.INCIDENT_MEDIA_SMS_MOCK === "true" || process.env.MOCK_SMS_PROVIDER === "true") {
    return "mock";
  }
  const raw = (process.env.SMS_PROVIDER ?? "").trim().toLowerCase();
  if (raw === "mock") return "mock";
  const parsed = smsProviderModeSchema.safeParse(raw === "sns" || raw === "twilio" || raw === "auto" || raw === "" ? "aws" : raw);
  if (parsed.success) return parsed.data;
  return "aws";
}

/**
 * PSAP table/bucket names are getters so NexiQ (and other lean Lambdas) can
 * import `env` without INCIDENTS_TABLE / AGENCIES_TABLE / ASSETS_BUCKET set.
 * Accessing a getter still throws if that handler actually needs the var.
 */
export const env = {
  region: required("AWS_REGION"),
  deploymentStage: process.env.DEPLOYMENT_STAGE?.trim() || "dev",
  get incidentsTable(): string {
    return required("INCIDENTS_TABLE");
  },
  get transcriptsTable(): string {
    return required("TRANSCRIPTS_TABLE");
  },
  get analysesTable(): string {
    return required("ANALYSES_TABLE");
  },
  auditTable: required("AUDIT_TABLE"),
  /** Immutable CJI deletion audit (optional in local; required for `retentionExecutor` in AWS). */
  dataDeletionAuditTable: process.env.DATA_DELETION_AUDIT_TABLE?.trim() ?? "",
  defaultRetentionPolicyId: process.env.DEFAULT_RETENTION_POLICY_ID?.trim() || "cjis-default-v1",
  /** CJIS-oriented defaults: incident 7y, transcript 3y, media 1y, analysis 3y (overridable per agency). */
  retentionIncidentDaysDefault: Math.max(
    1,
    Number.parseInt(process.env.RETENTION_INCIDENT_DAYS_DEFAULT ?? "2555", 10) || 2555,
  ),
  retentionTranscriptDaysDefault: Math.max(
    1,
    Number.parseInt(process.env.RETENTION_TRANSCRIPT_DAYS_DEFAULT ?? "1095", 10) || 1095,
  ),
  retentionMediaDaysDefault: Math.max(
    1,
    Number.parseInt(process.env.RETENTION_MEDIA_DAYS_DEFAULT ?? "365", 10) || 365,
  ),
  retentionAnalysisDaysDefault: Math.max(
    1,
    Number.parseInt(process.env.RETENTION_ANALYSIS_DAYS_DEFAULT ?? "1095", 10) || 1095,
  ),
  retentionPurgePageSize: Math.max(
    1,
    Math.min(100, Number.parseInt(process.env.RETENTION_PURGE_PAGE_SIZE ?? "25", 10) || 25),
  ),
  get agenciesTable(): string {
    return required("AGENCIES_TABLE");
  },
  get invitesTable(): string {
    return required("INVITES_TABLE");
  },
  /** Tenant access overrides (`access-overrides` table). Empty disables handlers (local/mock). */
  accessOverridesTable: process.env.ACCESS_OVERRIDES_TABLE?.trim() ?? "",
  networkEmergencyOverridesTable: process.env.NETWORK_EMERGENCY_OVERRIDES_TABLE?.trim() ?? "",
  agencyNetworkPolicySnsTopicArn: process.env.AGENCY_NETWORK_POLICY_SNS_TOPIC_ARN?.trim() ?? "",
  wafWebAclArn: process.env.WAF_WEB_ACL_ARN?.trim() ?? "",
  wafScope: process.env.WAF_SCOPE?.trim() || "REGIONAL",
  /** When false (default), IP/shift enforcement in `getUserContext` is skipped (local tests, gradual rollout). */
  networkAccessEnforcement: process.env.NETWORK_ACCESS_ENFORCEMENT === "true",
  /** Agency API clients (`api-clients` table). Empty disables external `/api/v1` except token errors. */
  apiClientsTable: process.env.API_CLIENTS_TABLE?.trim() ?? "",
  /** Outbound webhooks configuration (`webhooks` table). */
  webhooksTable: process.env.WEBHOOKS_TABLE?.trim() ?? "",
  /** Rate counters for external API (per client / category / minute). */
  externalApiRateLimitsTable: process.env.EXTERNAL_API_RATE_LIMITS_TABLE?.trim() ?? "",
  /** RC Lite `rclite_*` hashed API keys (separate from OAuth `/api/v1`). */
  rcLiteEnabled: process.env.RC_LITE_ENABLED === "true",
  rcLiteApiKeysTable: process.env.RC_LITE_API_KEYS_TABLE?.trim() ?? "",
  rcLiteRateLimitTable: process.env.RC_LITE_RATE_LIMIT_TABLE?.trim() ?? "",
  rcLiteUsageTable: process.env.RC_LITE_USAGE_TABLE?.trim() ?? "",
  rcLiteOverdueSuspendDays: Number.parseInt(process.env.RC_LITE_OVERDUE_SUSPEND_DAYS ?? "45", 10) || 45,
  /** Secrets Manager ARN holding the JWT signing secret for agency API access tokens. */
  externalApiJwtSecretArn: process.env.EXTERNAL_API_JWT_SECRET_ARN?.trim() ?? "",
  /** Optional Secrets Manager ARN for loading a dedicated webhook encryption passphrase. */
  externalApiEncryptionKeyArn: process.env.EXTERNAL_API_ENCRYPTION_KEY_ARN?.trim() ?? "",
  /**
   * @deprecated SEC-EXTSECRET-001 — inline fallback removed. This field is kept for backwards
   * compatibility only; it is no longer read by externalApiJwtSecret.ts.
   * Do NOT use EXTERNAL_API_JWT_SECRET env var — set EXTERNAL_API_JWT_SECRET_ARN (Secrets Manager).
   */
  externalApiJwtSecretInline: "",
  /** 32+ char key for encrypting webhook signing secrets at rest (or dev inline). */
  externalApiEncryptionKeyInline: process.env.EXTERNAL_API_ENCRYPTION_KEY?.trim() ?? "",
  /** Dry-run external calls (no outbound webhook HTTP). */
  externalApiMock: process.env.EXTERNAL_API_MOCK === "true",
  billingProfilesTable: process.env.BILLING_PROFILES_TABLE?.trim() ?? "",
  billingWebhookEventsTable: process.env.BILLING_WEBHOOK_EVENTS_TABLE?.trim() ?? "",
  get assetsBucket(): string {
    return required("ASSETS_BUCKET");
  },
  /** Optional — required for multilingual voice session + audio chunk routes. */
  languageSessionsTable: process.env.LANGUAGE_SESSIONS_TABLE?.trim() ?? "",
  /** Dispatcher → caller voice playback (telephony webhook or mock). */
  voiceBridgeEnabled: featureEnabled("VOICE_BRIDGE_ENABLED"),
  voiceBridgeTelephonyWebhookUrl: process.env.VOICE_BRIDGE_TELEPHONY_WEBHOOK_URL?.trim() ?? "",
  /**
   * Optional agency SOP: target lifecycle for transcript data in days (set via stack parameter
   * `TranscriptRetentionPolicyDays`). No automatic purge; used for admin/compliance surfacing and ops.
   */
  transcriptRetentionPolicyDays: process.env.TRANSCRIPT_RETENTION_POLICY_DAYS?.trim() ?? "",
  /**
   * When > 0, append transcript POST triggers analysis every N segments (same agency/auth as caller).
   * Set to 0 to disable (default).
   */
  autoAnalyzeEveryNSegments: Math.max(
    0,
    Number.parseInt(process.env.AUTO_ANALYZE_EVERY_N_SEGMENTS ?? "0", 10) || 0,
  ),
  cognitoUserPoolId: process.env.COGNITO_USER_POOL_ID?.trim() ?? "",
  /** Web app client id — used when attaching SAML IdPs to SupportedIdentityProviders. */
  cognitoClientId: process.env.COGNITO_CLIENT_ID?.trim() ?? "",
  /** Caller Video Assist (SMS + WebRTC) — empty disables video-assist HTTP handlers at runtime. */
  videoAssistTable: process.env.VIDEO_ASSIST_TABLE?.trim() ?? "",
  videoAssistPublicBaseUrl: process.env.VIDEO_ASSIST_PUBLIC_BASE_URL?.trim() ?? "",
  /** Live video V2 (tokenized caller link + dispatcher viewer). */
  enableLiveVideo: featureEnabled("ENABLE_LIVE_VIDEO"),
  liveVideoSessionsTable: process.env.LIVE_VIDEO_SESSIONS_TABLE?.trim() ?? "",
  liveVideoPublicBaseUrl: process.env.LIVE_VIDEO_PUBLIC_BASE_URL?.trim() ?? "",
  liveVideoSessionTtlSeconds: Math.max(
    120,
    Number.parseInt(process.env.LIVE_VIDEO_SESSION_TTL_SECONDS ?? "1800", 10) || 1800,
  ),
  liveVideoMaxDurationSeconds: Math.max(
    120,
    Number.parseInt(process.env.LIVE_VIDEO_MAX_DURATION_SECONDS ?? "900", 10) || 900,
  ),
  liveVideoHeartbeatTimeoutSeconds: Math.max(
    20,
    Number.parseInt(process.env.LIVE_VIDEO_HEARTBEAT_TIMEOUT_SECONDS ?? "45", 10) || 45,
  ),
  webrtcTurnSecretArn: process.env.WEBRTC_TURN_SECRET_ARN?.trim() ?? "",
  /**
   * IAM role assumed by the API to issue scoped STS credentials for KVS WebRTC in the browser.
   * When unset, live video uses legacy peer signaling via DynamoDB.
   */
  liveVideoKvsTokenRoleArn: process.env.LIVE_VIDEO_KVS_TOKEN_ROLE_ARN?.trim() ?? "",
  /**
   * Default **live + storage**: create a Kinesis video stream per session alongside the signaling channel.
   * Set `LIVE_VIDEO_STORAGE_MODE=off` to live-only (no `CreateStream`).
   */
  liveVideoStorageMode: (() => {
    const m = process.env.LIVE_VIDEO_STORAGE_MODE?.trim().toLowerCase() ?? "";
    if (m === "off" || m === "false" || m === "0" || m === "none") return "off" as const;
    if (m === "kvs" || m === "kvs-ingestion") return "kvs-ingestion" as const;
    return "kvs-ingestion" as const;
  })(),
  /** Data retention for the optional Kinesis **video** stream (hours). Min 1 when storage is used. */
  liveVideoKvsStreamRetentionHours: Math.max(
    1,
    Number.parseInt(process.env.LIVE_VIDEO_KVS_DATA_RETENTION_HOURS ?? "24", 10) || 24,
  ),
  /**
   * When true, calls UpdateMediaStorageConfiguration to attach the stream to the signaling channel.
   * Requires JoinStorageSession browser clients. Default on when unset (with kvs-ingestion).
   * Set LIVE_VIDEO_KVS_STORAGE_ATTACH_TO_CHANNEL=false for live-only P2P on a reserved unused stream.
   */
  liveVideoKvsStorageAttachToChannel: featureEnabled("LIVE_VIDEO_KVS_STORAGE_ATTACH_TO_CHANNEL"),
  /**
   * Export ended-session clips from KVS to the assets bucket via GetClip.
   * KVS retention is not S3; this is the long-lived copy. Default on when unset.
   */
  liveVideoExportToS3: featureEnabled("LIVE_VIDEO_EXPORT_TO_S3"),
  /** Async GetClip worker (InvocationType=Event). Empty in local/unit tests. */
  liveVideoExportFunctionName: process.env.LIVE_VIDEO_EXPORT_FUNCTION_NAME?.trim() ?? "",
  kvsWebrtcTagApp: process.env.KVS_WEBRTC_TAG_APP?.trim() || "rapid-cortex",
  kvsWebrtcTagEnvironment: process.env.KVS_WEBRTC_TAG_ENV?.trim() || process.env.DEPLOYMENT_STAGE?.trim() || "dev",
  /**
   * Silent Text (SMS → web chat). CFN `EnableSilentText` sets ENABLE_SILENT_TEXT on the Lambdas;
   * when false handlers must return 503 (see stack-app-sam-5). Unset → enabled (ops default-on).
   */
  enableSilentText: featureEnabled("ENABLE_SILENT_TEXT"),
  /** Empty table disables silent-text handlers even when the feature flag is on. */
  silentTextTable: process.env.SILENT_TEXT_TABLE?.trim() ?? "",
  silentTextPublicBaseUrl: process.env.SILENT_TEXT_PUBLIC_BASE_URL?.trim() ?? "",
  /** Pre-Arrival iQ (Response iQ caller guidance + ETA). Default ON when unset. */
  enablePreArrivalIq: featureEnabled("ENABLE_PRE_ARRIVAL_IQ"),
  preArrivalSessionsTable: process.env.PRE_ARRIVAL_SESSIONS_TABLE?.trim() ?? "",
  /**
   * G15 — origination number used as the OriginationIdentity for Pinpoint opt-out checks.
   * Defaults to the shared Pre-Arrival iQ number (+13198358230).
   */
  preArrivalSmsOriginationNumber:
    process.env.PRE_ARRIVAL_SMS_ORIGINATION_NUMBER?.trim() || "+13198358230",
  preArrivalInstructionLibraryTable:
    process.env.PRE_ARRIVAL_INSTRUCTION_LIBRARY_TABLE?.trim() ?? "",
  protocolCompatibilityTable: process.env.PROTOCOL_COMPATIBILITY_TABLE?.trim() ?? "",
  reconciliationAuditTable: process.env.RECONCILIATION_AUDIT_TABLE?.trim() ?? "",
  preArrivalPublicBaseUrl: process.env.PRE_ARRIVAL_PUBLIC_BASE_URL?.trim() ?? "",
  /** Pinpoint — caller GPS SMS links; empty table disables handlers. */
  pinpointLinksTable: process.env.PINPOINT_LINKS_TABLE?.trim() ?? "",
  pinpointPublicBaseUrl: process.env.PINPOINT_PUBLIC_BASE_URL?.trim() ?? "",
  pinpointSmsMock: process.env.PINPOINT_SMS_MOCK === "true",
  enablePinpoint: featureEnabled("ENABLE_PINPOINT"),
  /**
   * Escort iQ™ (higher-ed Campus only). Fail-closed — unset/false disables.
   * Tenant must also set campus.config.escortIq.enabled.
   */
  enableEscortIq: featureEnabled("ENABLE_ESCORT_IQ", false),
  /**
   * Digital business cards. Fail-closed. A tenant config row can turn the
   * feature on for one agency while this global default stays off.
   */
  enableBusinessCards: featureEnabled("ENABLE_BUSINESS_CARDS", false),
  /**
   * NexCort iQ Campus Alerts (higher-ed Campus only). Fail-closed — unset/false disables.
   * Tenant must also set campus.config.campusAlerts.enabled.
   */
  enableCampusAlerts: featureEnabled("ENABLE_CAMPUS_ALERTS", false),
  /** HMAC secret for tenant-scoped phone lookup digests (prefer ARN). */
  campusAlertsPhoneHmacSecret: process.env.CAMPUS_ALERTS_PHONE_HMAC_SECRET?.trim() ?? "",
  campusAlertsPhoneHmacSecretArn:
    process.env.CAMPUS_ALERTS_PHONE_HMAC_SECRET_ARN?.trim() ?? "",
  /** AES key material for phone-at-rest (prefer ARN). */
  campusAlertsPhoneEncSecret: process.env.CAMPUS_ALERTS_PHONE_ENC_SECRET?.trim() ?? "",
  campusAlertsPhoneEncSecretArn: process.env.CAMPUS_ALERTS_PHONE_ENC_SECRET_ARN?.trim() ?? "",

  /** SMS location tokens for campus/venue citizen GPS links. */
  locationTokensTable: process.env.LOCATION_TOKENS_TABLE?.trim() ?? "",
  smsRoutingTable: process.env.SMS_ROUTING_TABLE?.trim() ?? "",
  unroutedSmsDlqUrl: process.env.UNROUTED_SMS_DLQ_URL?.trim() ?? "",
  locatePublicBaseUrl: process.env.LOCATE_PUBLIC_BASE_URL?.trim() ?? "",
  locateSmsMock: process.env.LOCATE_SMS_MOCK === "true",
  carrierLocationMock: process.env.CARRIER_LOCATION_MOCK === "true",
  appPublicBaseUrl: process.env.APP_PUBLIC_BASE_URL?.trim() ?? "",
  enableSmsLocation: featureEnabled("ENABLE_SMS_LOCATION"),
  /** Surge — duplicate-call clusters; empty table disables handlers. */
  surgeClustersTable: process.env.SURGE_CLUSTERS_TABLE?.trim() ?? "",
  enableSurge: featureEnabled("ENABLE_SURGE"),
  enableConnectNest: featureEnabled("ENABLE_CONNECT_NEST"),
  enableConnectWyze: featureEnabled("ENABLE_CONNECT_WYZE"),
  /** Milestone XProtect — on-prem Bridge Protocol (default on when unset). */
  enableMilestoneXprotect: featureEnabled("ENABLE_MILESTONE_XPROTECT"),
  milestoneConnectionsTableName: process.env.MILESTONE_CONNECTIONS_TABLE?.trim() ?? "",
  milestoneBridgeCredentialsSecretArn:
    process.env.MILESTONE_BRIDGE_CREDENTIALS_SECRET_ARN?.trim() ?? "",
  nestTokensTableName: process.env.NEST_TOKENS_TABLE?.trim() ?? "",
  nestOauthStateTableName: process.env.NEST_OAUTH_STATE_TABLE?.trim() ?? "",
  nestConsentTableName: process.env.NEST_CONSENT_TABLE?.trim() ?? "",
  nestCitizenAccountsTableName: process.env.NEST_CITIZEN_ACCOUNTS_TABLE?.trim() ?? "",
  nestKmsKeyArn: process.env.NEST_KMS_KEY_ARN?.trim() ?? "",
  nestConsentHmacSecretArn: process.env.NEST_CONSENT_HMAC_SECRET_ARN?.trim() ?? "",
  nestRcOauthSecretArn: process.env.NEST_RC_OAUTH_SECRET_ARN?.trim() ?? "",
  wyzeRegistrationsTableName: process.env.WYZE_REGISTRATIONS_TABLE?.trim() ?? "",
  wyzeConsentTableName: process.env.WYZE_CONSENT_TABLE?.trim() ?? "",
  wyzeKmsKeyArn: process.env.WYZE_KMS_KEY_ARN?.trim() ?? "",
  wyzeApiKeysSecretArn: process.env.WYZE_API_KEYS_SECRET_ARN?.trim() ?? "",
  /** Public execute-api origin for citizen consent landing links (Nest / Wyze). */
  connectPublicApiBaseUrl:
    process.env.CONNECT_PUBLIC_API_BASE_URL?.trim() || "https://api.rapidcortex.us",
  internalServiceKey: process.env.INTERNAL_SERVICE_KEY?.trim() ?? "",
  /** Automated QA scoring (F1) — empty table names disable QA HTTP handlers at runtime. */
  qaSessionsTable: process.env.QA_SESSIONS_TABLE?.trim() ?? "",
  qaTemplatesTable: process.env.QA_TEMPLATES_TABLE?.trim() ?? "",
  qaScorecardsTable: process.env.QA_SCORECARDS_TABLE?.trim() ?? "",
  coachingNotesTable: process.env.COACHING_NOTES_TABLE?.trim() ?? "",
  incidentTimelineTable: process.env.INCIDENT_TIMELINE_TABLE?.trim() ?? "",
  callerLocationsTable: process.env.CALLER_LOCATIONS_TABLE?.trim() ?? "",
  responderConnectionsTable: process.env.RESPONDER_CONNECTIONS_TABLE?.trim() ?? "",
  /** KVS ARN for authorized responder listen-in (fail-soft when unset). */
  incidentAudioStreamArn: process.env.INCIDENT_AUDIO_STREAM_ARN?.trim() ?? "",
  /** Emergency Connect — hospital pre-arrival alerts (optional tables). */
  enableEmergencyConnect: featureEnabled("ENABLE_EMERGENCY_CONNECT"),
  hospitalPreAlertsTable: process.env.HOSPITAL_PREALERTS_TABLE?.trim() ?? "",
  hospitalProfilesTable: process.env.HOSPITAL_PROFILES_TABLE?.trim() ?? "",
  emergencyConnectMock: process.env.EMERGENCY_CONNECT_MOCK === "true",
  emergencyConnectSeedDemo: process.env.EMERGENCY_CONNECT_SEED_DEMO === "true",
  /** Hospital routing — live capacity, diversion status, transport recommendations. */
  enableHospitalRouting: featureEnabled("ENABLE_HOSPITAL_ROUTING"),
  hospitalCapacityTable: process.env.HOSPITAL_CAPACITY_TABLE?.trim() ?? "",
  hospitalRoutingMock: process.env.HOSPITAL_ROUTING_MOCK === "true",
  hospitalRoutingSeedDemo: process.env.HOSPITAL_ROUTING_SEED_DEMO === "true",
  transitVehiclesTable: process.env.TRANSIT_VEHICLES_TABLE?.trim() ?? "",
  transitRoutesTable: process.env.TRANSIT_ROUTES_TABLE?.trim() ?? "",
  transitStationsTable: process.env.TRANSIT_STATIONS_TABLE?.trim() ?? "",
  transitOperatorsTable: process.env.TRANSIT_OPERATORS_TABLE?.trim() ?? "",
  transitIncidentsTable: process.env.TRANSIT_INCIDENTS_TABLE?.trim() ?? "",
  transitReportsTable: process.env.TRANSIT_REPORTS_TABLE?.trim() ?? "",
  transitConfigTable: process.env.TRANSIT_CONFIG_TABLE?.trim() ?? "",
  transitGpsMock: process.env.TRANSIT_GPS_MOCK === "true" || process.env.TRANSIT_GPS_MOCK === "1",
  slaBacklogSnapshotsTable: process.env.SLA_BACKLOG_SNAPSHOTS_TABLE?.trim() ?? "",
  warRoomsTable: process.env.WAR_ROOMS_TABLE?.trim() ?? "",
  warRoomMessagesTable: process.env.WAR_ROOM_MESSAGES_TABLE?.trim() ?? "",
  /** When true, war-room HTTP requires the incident_command.* addon. Default false for pilot UX. */
  warRoomsRequireAddon:
    process.env.WAR_ROOMS_REQUIRE_ADDON === "true" || process.env.WAR_ROOMS_REQUIRE_ADDON === "1",
  stakeholderPagesTable: process.env.STAKEHOLDER_PAGES_TABLE?.trim() ?? "",
  postIncidentReviewsTable: process.env.POST_INCIDENT_REVIEWS_TABLE?.trim() ?? "",
  agencyReportsTable: process.env.AGENCY_REPORTS_TABLE?.trim() ?? "",
  enableQaScoring: featureEnabled("ENABLE_QA_SCORING"),
  /** When true with ENABLE_QA_SCORING, successful incident analysis triggers QA scoring for draft/failed sessions on that incident. */
  enableQaScoreAfterAnalysis: featureEnabled("ENABLE_QA_SCORE_AFTER_ANALYSIS"),
  qaScoringMock: process.env.QA_SCORING_MOCK === "true",
  /** Bedrock model id for structured QA JSON (prefer us.anthropic.claude-haiku-4-5-… inference profile). */
  qaBedrockModelId: process.env.QA_BEDROCK_MODEL_ID?.trim() ?? "",
  /** F2 caller media — empty table disables incident media HTTP handlers. */
  incidentMediaTable: process.env.INCIDENT_MEDIA_TABLE?.trim() ?? "",
  enableIncidentMedia: featureEnabled("ENABLE_INCIDENT_MEDIA"),
  incidentMediaPublicBaseUrl: process.env.INCIDENT_MEDIA_PUBLIC_BASE_URL?.trim() ?? "",
  incidentMediaTokenTtlMinutes: Math.max(
    15,
    Number.parseInt(process.env.INCIDENT_MEDIA_TOKEN_TTL_MINUTES ?? "120", 10) || 120,
  ),
  incidentMediaUploadUrlTtlSeconds: Math.max(
    60,
    Number.parseInt(process.env.INCIDENT_MEDIA_UPLOAD_URL_TTL_SECONDS ?? "900", 10) || 900,
  ),
  incidentMediaMaxUploadBytes: Math.max(
    1024,
    Number.parseInt(process.env.INCIDENT_MEDIA_MAX_UPLOAD_BYTES ?? `${50 * 1024 * 1024}`, 10) ||
      50 * 1024 * 1024,
  ),
  incidentMediaSnsDirect: process.env.INCIDENT_MEDIA_SNS_DIRECT === "1",
  incidentMediaSmsMock: process.env.INCIDENT_MEDIA_SMS_MOCK === "true",
  smsProvider: resolveSmsProviderMode(),
  mockSmsProvider: process.env.MOCK_SMS_PROVIDER === "true",
  awsSmsRegion: process.env.AWS_SMS_REGION?.trim() ?? "",
  awsSmsUseSimulator: process.env.AWS_SMS_USE_SIMULATOR === "true",
  /** Non-secret AWS End User Messaging config (set in template; not credentials). */
  awsSmsConfigurationSetName: process.env.AWS_SMS_CONFIGURATION_SET_NAME?.trim() ?? "",
  awsSmsPoolId: process.env.AWS_SMS_POOL_ID?.trim() ?? "",
  /** When >0, overrides INCIDENT_MEDIA_TOKEN_TTL_MINUTES for upload-token expiry. */
  mediaUploadTokenTtlSeconds: Math.max(
    0,
    Number.parseInt(process.env.MEDIA_UPLOAD_TOKEN_TTL_SECONDS ?? "0", 10) || 0,
  ),
  /** F4 — SOP-aware protocol surfacing (also controls upload-url handler). */
  enableSopProtocolAi: featureEnabled("ENABLE_SOP_PROTOCOL_AI"),
  /** Supervisor SOP Intelligence — discrepancy → pattern ≥3 → Claude pending update. Default on. */
  enableSopIntelligence: featureEnabled("ENABLE_SOP_INTELLIGENCE"),
  sopIntelligenceReportsTable: process.env.SOP_INTELLIGENCE_REPORTS_TABLE?.trim() ?? "",
  sopIntelligencePatternsTable: process.env.SOP_INTELLIGENCE_PATTERNS_TABLE?.trim() ?? "",
  sopIntelligencePendingTable: process.env.SOP_INTELLIGENCE_PENDING_TABLE?.trim() ?? "",
  sopIntelligenceLibraryTable: process.env.SOP_INTELLIGENCE_LIBRARY_TABLE?.trim() ?? "",
  sopIntelligencePatternAnalyzerFunctionName:
    process.env.SOP_INTELLIGENCE_PATTERN_ANALYZER_FUNCTION_NAME?.trim() ?? "",
  sopIntelligenceClaudeMock:
    process.env.SOP_INTELLIGENCE_CLAUDE_MOCK === "true" || process.env.BEDROCK_MOCK === "1",
  sopIntelligencePatternThreshold: Math.max(
    1,
    Number.parseInt(process.env.SOP_INTELLIGENCE_PATTERN_THRESHOLD ?? "3", 10) || 3,
  ),
  sopDetectEveryNSegments: Math.max(
    0,
    Number.parseInt(process.env.SOP_DETECT_EVERY_N_SEGMENTS ?? "0", 10) || 0,
  ),
  sopDetectionMock: process.env.SOP_DETECTION_MOCK === "true",
  sopUploadUrlTtlSeconds: Math.max(
    60,
    Number.parseInt(process.env.SOP_UPLOAD_URL_TTL_SECONDS ?? "900", 10) || 900,
  ),
  /** F3 — non-emergency triage rows in analyses table. */
  enableNonEmergencyTriage: featureEnabled("ENABLE_NON_EMERGENCY_TRIAGE"),
  triageDetectEveryNSegments: Math.max(
    0,
    Number.parseInt(process.env.TRIAGE_DETECT_EVERY_N_SEGMENTS ?? "0", 10) || 0,
  ),
  triageMock: process.env.TRIAGE_MOCK === "true",
  nonEmergencyQueueTable: process.env.NON_EMERGENCY_QUEUE_TABLE?.trim() ?? "",
  /** NG911 assist: diversion workflows, EIDO, Additional Data packages. */
  enableNg911Assist: featureEnabled("ENABLE_NG911_ASSIST"),
  ng911AssistTable: process.env.NG911_ASSIST_TABLE?.trim() ?? "",
  ng911DiversionMockSms: process.env.NG911_DIVERSION_MOCK_SMS === "true",
  /**
   * NexCort Connect — non-emergency AI call management. Operational default on when unset.
   * CAD push / RMS draft / demo mode / recording remain fail-closed.
   */
  enableCallAssist: featureEnabled("ENABLE_CALL_ASSIST"),
  enableCallAssistGreetingConfig: featureEnabled("ENABLE_CALL_ASSIST_GREETING_CONFIG"),
  callAssistTable: process.env.CALL_ASSIST_TABLE?.trim() ?? "",
  enableVerticalAlerts: featureEnabled("ENABLE_VERTICAL_ALERTS"),
  enableEnsTestProgram: featureEnabled("ENABLE_ENS_TEST_PROGRAM"),
  enableFourwinds: featureEnabled("ENABLE_FOURWINDS"),
  fourwindsApiBaseUrl: process.env.FOURWINDS_API_BASE_URL?.trim() ?? "",
  fourwindsSecretArn: process.env.FOURWINDS_SECRET_ARN?.trim() ?? "",
  verticalAlertsTable: process.env.VERTICAL_ALERTS_TABLE?.trim() ?? "",
  alertShortCodeSsmPrefix: process.env.ALERT_SHORT_CODE_SSM_PREFIX?.trim() || "/rc/alerts/short-code/",
  alertEmailSender: process.env.ALERT_EMAIL_SENDER?.trim() || "alerts@alerts.rapidcortex.us",
  alertSesMock: process.env.ALERT_SES_MOCK === "true" || process.env.ALERT_SES_MOCK === "1",
  enablePhysicalSecurityIngest: featureEnabled("ENABLE_PHYSICAL_SECURITY_INGEST"),
  physicalSecurityTable: process.env.PHYSICAL_SECURITY_TABLE?.trim() ?? "",
  physicalSecurityWebhookSecret: process.env.PHYSICAL_SECURITY_WEBHOOK_SECRET?.trim() ?? "",
  physicalSecurityIngestMock:
    process.env.ENABLE_PHYSICAL_SECURITY_INGEST_MOCK === "true" ||
    process.env.ENABLE_PHYSICAL_SECURITY_INGEST_MOCK === "1",
  physicalSecurityCommandsEnabled:
    process.env.PHYSICAL_SECURITY_COMMANDS_ENABLED === "true" ||
    process.env.PHYSICAL_SECURITY_COMMANDS_ENABLED === "1" ||
    process.env.ENABLE_PHYSICAL_SECURITY_COMMANDS === "true" ||
    process.env.ENABLE_PHYSICAL_SECURITY_COMMANDS === "1",
  enableCallAssistCadPush: featureEnabled("ENABLE_CALL_ASSIST_CAD_PUSH", false),
  enableCallAssistRmsDraft: featureEnabled("ENABLE_CALL_ASSIST_RMS_DRAFT", false),
  enableCallAssistDemoMode: featureEnabled("ENABLE_CALL_ASSIST_DEMO_MODE", false),
  enableCallAssistRecording: featureEnabled("ENABLE_CALL_ASSIST_RECORDING", false),
  callAssistConnectMock:
    process.env.CALL_ASSIST_CONNECT_MOCK === "true" || process.env.CALL_ASSIST_CONNECT_MOCK === "1",
  connectInstanceId: process.env.CONNECT_INSTANCE_ID?.trim() ?? "",
  callAssistContactFlowId: process.env.CALL_ASSIST_CONTACT_FLOW_ID?.trim() ?? "",
  callAssistOutboundCallerId: process.env.CALL_ASSIST_OUTBOUND_CALLER_ID?.trim() ?? "",
  callAssistConnectWebhookSecretArn: process.env.CALL_ASSIST_CONNECT_WEBHOOK_SECRET_ARN?.trim() ?? "",
  /** Local/dev only. Production must use CALL_ASSIST_CONNECT_WEBHOOK_SECRET_ARN. */
  callAssistConnectWebhookSecret: process.env.CALL_ASSIST_CONNECT_WEBHOOK_SECRET?.trim() ?? "",
  callAssistSeedProfile: process.env.CALL_ASSIST_SEED_PROFILE?.trim().toLowerCase() ?? "",
  /** First-tenant overlay agencyId. Default kcpd. Never applied to other agencies. */
  callAssistSeedAgencyId: process.env.CALL_ASSIST_SEED_AGENCY_ID?.trim() || "kcpd",
  /** Lex CreateBot / rebuild. Default mock so CI never calls AWS Lex. */
  callAssistLexMock:
    process.env.CALL_ASSIST_LEX_MOCK !== "false" && process.env.CALL_ASSIST_LEX_MOCK !== "0",
  callAssistRapidSosMock: process.env.CALL_ASSIST_RAPIDSOS_MOCK !== "false",
  /**
   * RC Translate — bidirectional Transcribe → Translate → Polly. Operational default on when unset.
   * Live AWS speech APIs stay mock unless TRANSLATE_MOCK is explicitly false.
   */
  enableRcTranslate: featureEnabled("ENABLE_RC_TRANSLATE"),
  /** Incident Context Cards — included all plans. Default on when unset. */
  enableContextCards: featureEnabled("ENABLE_CONTEXT_CARDS"),
  /** Command Intelligence — billable add-on. Default on when unset. */
  enableCommandIntelligence: featureEnabled("ENABLE_COMMAND_INTELLIGENCE"),
  /** NexiQ Vault — billable add-on. Default on when unset. */
  enableNexiqVault: featureEnabled("ENABLE_NEXIQ_VAULT"),
  contextAddressCacheTable: process.env.CONTEXT_ADDRESS_CACHE_TABLE?.trim() ?? "",
  contextSafetyFlagsTable: process.env.CONTEXT_SAFETY_FLAGS_TABLE?.trim() ?? "",
  dailyMetricsSnapshotTable: process.env.DAILY_METRICS_SNAPSHOT_TABLE?.trim() ?? "",
  vaultIncidentsTable: process.env.VAULT_INCIDENTS_TABLE?.trim() ?? "",
  vaultLocationIndexTable: process.env.VAULT_LOCATION_INDEX_TABLE?.trim() ?? "",
  vaultIngestionJobsTable: process.env.VAULT_INGESTION_JOBS_TABLE?.trim() ?? "",
  vaultIngestBucket: process.env.VAULT_INGEST_BUCKET?.trim() ?? "",
  /** NexCort Vision™ — AI visual intelligence. Default on when unset. */
  enableRapidVision: featureEnabled("ENABLE_RAPID_VISION"),
  enableRapidVisionNest: featureEnabled("ENABLE_RAPID_VISION_NEST"),
  enableRapidVisionCallerVideo: featureEnabled("ENABLE_RAPID_VISION_CALLER_VIDEO"),
  enableRapidVisionDemo: featureEnabled("ENABLE_RAPID_VISION_DEMO"),
  enableRapidVisionAiWriter: featureEnabled("ENABLE_RAPID_VISION_AI_WRITER"),
  enableRapidVisionRekognition: featureEnabled("ENABLE_RAPID_VISION_REKOGNITION"),
  enableRapidVisionTranscript: featureEnabled("ENABLE_RAPID_VISION_TRANSCRIPT"),
  /**
   * NexCort Vision™ AI Scene Intelligence — proactive camera alerts.
   * Spec alias ENABLE_VISION_AI. Nested under ENABLE_RAPID_VISION. Default on.
   */
  enableRapidVisionSceneIntel:
    featureEnabled("ENABLE_RAPID_VISION") && featureEnabled("ENABLE_VISION_AI"),
  enableVisionAiClaude: featureEnabled("ENABLE_VISION_AI_CLAUDE"),
  enableVisionAiThumbnails: featureEnabled("ENABLE_VISION_AI_THUMBNAILS"),
  enableVisionAiWs: featureEnabled("ENABLE_VISION_AI_WS"),
  enableVisionAiAdmin: featureEnabled("ENABLE_VISION_AI_ADMIN"),
  /** NexCort iQ Video — agency-owned VMS wall / DVR. Default on when unset. */
  enableRcVideo: featureEnabled("ENABLE_RC_VIDEO"),
  enableRcVideoAnalytics: featureEnabled("ENABLE_RC_VIDEO_ANALYTICS", false),
  enableRcVmsFederation: featureEnabled("ENABLE_RC_VMS_FEDERATION"),
  /** When true, attaches KVS media storage to the live signaling channel (breaks P2P wall viewers). Default off. */
  enableRcVideoAttachStorage: featureEnabled("ENABLE_RC_VIDEO_ATTACH_STORAGE", false),
  /** On-prem PTZ sidecar base URL. Empty → mock relay (CI / no gateway). */
  videoGatewayUrl: process.env.VIDEO_GATEWAY_URL?.trim() ?? "",
  videoGatewaySecretArn: process.env.VIDEO_GATEWAY_SECRET_ARN?.trim() ?? "",
  /** Local/dev only. Production must use VIDEO_GATEWAY_SECRET_ARN. */
  videoGatewaySecret: process.env.VIDEO_GATEWAY_SECRET?.trim() ?? "",
  videoGatewayMock:
    process.env.VIDEO_GATEWAY_MOCK === "true" || process.env.VIDEO_GATEWAY_MOCK === "1",
  videoWallConfigsTable: process.env.VIDEO_WALL_CONFIGS_TABLE?.trim() ?? "",
  videoClipsTable: process.env.VIDEO_CLIPS_TABLE?.trim() ?? "",
  videoClipExporterFunction: process.env.VIDEO_CLIP_EXPORTER_FUNCTION?.trim() ?? "",
  visionCamerasTable: process.env.VISION_CAMERAS_TABLE?.trim() ?? "",
  visionSessionsTable: process.env.VISION_SESSIONS_TABLE?.trim() ?? "",
  visionObservationsTable: process.env.VISION_OBSERVATIONS_TABLE?.trim() ?? "",
  visionOwnerConsentTable: process.env.VISION_OWNER_CONSENT_TABLE?.trim() ?? "",
  visionTranscriptsTable: process.env.VISION_TRANSCRIPTS_TABLE?.trim() ?? "",
  visionEventsTable: process.env.VISION_EVENTS_TABLE?.trim() ?? "",
  visionSceneClassifyQueueUrl: process.env.VISION_SCENE_CLASSIFY_QUEUE_URL?.trim() ?? "",
  visionSceneDescribeQueueUrl: process.env.VISION_SCENE_DESCRIBE_QUEUE_URL?.trim() ?? "",
  visionSceneSupervisorTopicArn: process.env.VISION_SCENE_SUPERVISOR_TOPIC_ARN?.trim() ?? "",
  visionSceneIntelAgencyIds: (process.env.VISION_SCENE_INTEL_AGENCY_IDS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean),
  visionTranscriptWorkerFunction: process.env.VISION_TRANSCRIPT_WORKER_FUNCTION?.trim() ?? "",
  visionTranscriptLanguage: process.env.VISION_TRANSCRIPT_LANGUAGE?.trim() || "en-US",
  /**
   * Default mock so CI never calls ffmpeg/Transcribe Streaming.
   * Set VISION_TRANSCRIPT_MOCK=false for live scene audio.
   */
  visionTranscriptMock:
    process.env.VISION_TRANSCRIPT_MOCK !== "false" && process.env.VISION_TRANSCRIPT_MOCK !== "0",
  visionArtifactsBucket: process.env.VISION_ARTIFACTS_BUCKET?.trim() ?? "",
  visionAiWriterIntervalSeconds: Number(process.env.VISION_AI_WRITER_INTERVAL_SECONDS ?? "30"),
  visionMaxActiveAnalysesPerAgency: Number(process.env.VISION_MAX_ACTIVE_ANALYSES_PER_AGENCY ?? "10"),
  /** Default mock so CI never calls Claude. Set VISION_AI_MOCK=false for live Vision. */
  visionAiMock: process.env.VISION_AI_MOCK !== "false" && process.env.VISION_AI_MOCK !== "0",
  anthropicApiKey: process.env.ANTHROPIC_API_KEY?.trim() ?? "",
  anthropicApiKeySecretArn: process.env.ANTHROPIC_API_KEY_SECRET_ARN?.trim() ?? "",

  translateSessionsTable: process.env.TRANSLATE_SESSIONS_TABLE?.trim() ?? "",
  translateSegmentsTable: process.env.TRANSLATE_SEGMENTS_TABLE?.trim() ?? "",
  translateConnectionsTable: process.env.TRANSLATE_CONNECTIONS_TABLE?.trim() ?? "",
  translateAudioBucket: process.env.TRANSLATE_AUDIO_BUCKET?.trim() ?? "",
  /** wss:// endpoint returned to clients (includes stage). */
  translateWsEndpoint: process.env.TRANSLATE_WS_ENDPOINT?.trim() ?? "",
  /** https:// management API for PostToConnection (no trailing slash). */
  translateWsApiEndpoint: process.env.TRANSLATE_WS_API_ENDPOINT?.trim() ?? "",
  translateWsSecretArn: process.env.TRANSLATE_WS_SECRET_ARN?.trim() ?? "",
  /** Tests / local only. Production must use TRANSLATE_WS_SECRET_ARN. */
  translateWsSecret: process.env.TRANSLATE_WS_SECRET?.trim() ?? "",
  /** Default mock so CI never calls Transcribe / Translate / Polly / Bedrock. */
  translateMock: process.env.TRANSLATE_MOCK !== "false" && process.env.TRANSLATE_MOCK !== "0",
  /** Internal write-back to campus/venue/hospital note APIs. Empty = mock write-back. */
  internalApiKey: process.env.INTERNAL_API_KEY?.trim() ?? "",
  venueApiUrl: process.env.VENUE_API_URL?.trim() ?? "",
  campusApiUrl: process.env.CAMPUS_API_URL?.trim() ?? "",
  hospitalApiUrl: process.env.HOSPITAL_API_URL?.trim() ?? "",
  callAssistRapidSosSecretArn: process.env.CALL_ASSIST_RAPIDSOS_SECRET_ARN?.trim() ?? "",
  /** Default mock so CI never calls Comprehend. Set CALL_ASSIST_VOICE_EMOTION_MOCK=false for live DetectSentiment. */
  callAssistVoiceEmotionMock:
    process.env.CALL_ASSIST_VOICE_EMOTION_MOCK !== "false" && process.env.CALL_ASSIST_VOICE_EMOTION_MOCK !== "0",
  enableCallAssistVoiceEmotion: featureEnabled("ENABLE_CALL_ASSIST_VOICE_EMOTION"),
  enableCallAssistDiarization: featureEnabled("ENABLE_CALL_ASSIST_DIARIZATION"),
  enableCallAssistSmsConfirmation: featureEnabled("ENABLE_CALL_ASSIST_SMS_CONFIRMATION"),
  enableCallAssistSmsChannel: featureEnabled("ENABLE_CALL_ASSIST_SMS_CHANNEL"),
  enableCallAssistSmsMedia: featureEnabled("ENABLE_CALL_ASSIST_SMS_MEDIA"),
  enableCallAssistSmsTranslate: featureEnabled("ENABLE_CALL_ASSIST_SMS_TRANSLATE"),
  callAssistSmsMediaBucket: process.env.CALL_ASSIST_SMS_MEDIA_BUCKET?.trim() ?? "",
  callAssistRekognitionMock:
    process.env.CALL_ASSIST_REKOGNITION_MOCK === "true" || process.env.CALL_ASSIST_REKOGNITION_MOCK === "1",
  callAssistLexBotId: process.env.CALL_ASSIST_LEX_BOT_ID?.trim() ?? "",
  callAssistLexBotAliasId: process.env.CALL_ASSIST_LEX_BOT_ALIAS_ID?.trim() ?? "",
  callAssistSmsOriginationNumber:
    process.env.CALL_ASSIST_SMS_ORIGINATION_NUMBER?.trim() ||
    process.env.CALL_ASSIST_OUTBOUND_CALLER_ID?.trim() ||
    "",
  callAssistSmsDefaultAgencyId: process.env.CALL_ASSIST_SMS_DEFAULT_AGENCY_ID?.trim() ?? "",
  /**
   * Field app — 911 Dispatch (view/coach/log) + workspace access requests.
   * Operational default on when unset.
   */
  enableFieldCommand: featureEnabled("ENABLE_FIELD_COMMAND"),
  fieldCommandTable: process.env.FIELD_COMMAND_TABLE?.trim() ?? "",
  /**
   * NexCort iQ Field v2 — Responder, Supervisor, Installer & Command unified contracts.
   * Operational default on when unset; set to false for emergency rollback.
   */
  enableFieldResponderV2: featureEnabled("ENABLE_FIELD_RESPONDER_V2"),
  responderOpsTable: process.env.RESPONDER_OPS_TABLE?.trim() ?? "",
  responderCadOutboxQueueUrl: process.env.RESPONDER_CAD_OUTBOX_QUEUE_URL?.trim() ?? "",
  snsApnsPlatformAppArn: process.env.SNS_APNS_PLATFORM_APP_ARN?.trim() ?? "",
  snsFcmPlatformAppArn: process.env.SNS_FCM_PLATFORM_APP_ARN?.trim() ?? "",
  pushMock:
    process.env.PUSH_MOCK === "1" ||
    process.env.PUSH_MOCK === "true" ||
    process.env.SMS_MOCK === "1",
  /** Per-field incident picture confidence (F-confidence). */
  enableFieldConfidence: featureEnabled("ENABLE_FIELD_CONFIDENCE"),
  /** Live auto-rescoring interval; 0 disables. Unset → 5 (operational default). */
  confidenceScoreEveryNSegments: Math.max(
    0,
    Number.parseInt(process.env.CONFIDENCE_SCORE_EVERY_N_SEGMENTS ?? "5", 10) || 0,
  ),
  confidenceScoringMock: process.env.CONFIDENCE_SCORING_MOCK === "true",
  /**
   * Block CAD write-back when field-confidence pictureStatus is INCOMPLETE/CONFLICTED.
   * Default on when unset; only applies when ENABLE_FIELD_CONFIDENCE is on and an analysis exists.
   */
  enableCadConfidenceGate: featureEnabled("ENABLE_CAD_CONFIDENCE_GATE"),
  /** Agency CAD nature → RC type/SOP mapping on ingest. Operational default on. */
  enableCadNatureMapping: featureEnabled("ENABLE_CAD_NATURE_MAPPING"),
  /** F6 — predictive staffing intelligence. */
  enablePredictiveStaffing: featureEnabled("ENABLE_PREDICTIVE_STAFFING", false),
  predictiveStaffingMock: process.env.PREDICTIVE_STAFFING_MOCK === "true",
  staffingForecastTable: process.env.STAFFING_FORECAST_TABLE?.trim() ?? "",
  /** F5 — supervisor-only trauma keyword flags. */
  enableDispatcherWellness: featureEnabled("ENABLE_DISPATCHER_WELLNESS"),
  traumaFlagsTable: process.env.TRAUMA_FLAGS_TABLE?.trim() ?? "",
  enableCallerCard: featureEnabled("ENABLE_CALLER_CARD"),
  premiseNotesTable: process.env.PREMISE_NOTES_TABLE?.trim() ?? "",
  dispatcherCoachingNotesTable: process.env.DISPATCHER_COACHING_NOTES_TABLE?.trim() ?? "",
  incidentSharesTable: process.env.INCIDENT_SHARES_TABLE?.trim() ?? "",
  agencySharePartnersTable: process.env.AGENCY_SHARE_PARTNERS_TABLE?.trim() ?? "",
  enableCrossJurisdictionShares: featureEnabled("ENABLE_CROSS_JURISDICTION_SHARES"),
  /** Channel / talk group monitoring — manual assignment MVP (default off). */
  enableChannelMonitoring: featureEnabled("ENABLE_CHANNEL_MONITORING", false),
  channelConfigTable: process.env.CHANNEL_CONFIG_TABLE?.trim() ?? "",
  incidentChannelAssignmentsTable: process.env.INCIDENT_CHANNEL_ASSIGNMENTS_TABLE?.trim() ?? "",
  analyticsCachePrefix: process.env.ANALYTICS_CACHE_PREFIX?.trim() || "analytics/v1",
  /**
   * Option 1 desktop (macOS) — object key inside `ASSETS_BUCKET` for the signed/notarized DMG.
   * When empty, admin download API reports `available: false` (no presigned URL).
   */
  desktopMacosS3Key: process.env.DESKTOP_MACOS_S3_KEY?.trim() ?? "",
  desktopMacosVersion: process.env.DESKTOP_MACOS_VERSION?.trim() || "1.0.0",
  desktopMacosReleasedAt: process.env.DESKTOP_MACOS_RELEASED_AT?.trim() ?? "",
  desktopMacosMinOs: process.env.DESKTOP_MACOS_MIN_OS?.trim() || "13.0",
  desktopMacosSha256: process.env.DESKTOP_MACOS_SHA256?.trim() ?? "",
  desktopMacosFileBytes: Math.max(
    0,
    Number.parseInt(process.env.DESKTOP_MACOS_FILE_BYTES ?? "0", 10) || 0,
  ),
  desktopMacosArtifactName: process.env.DESKTOP_MACOS_ARTIFACT_NAME?.trim() || "RapidCortex-1.0.0.dmg",
  /** Windows installer key in `ASSETS_BUCKET` (e.g. desktop/releases/RapidCortexSetup.exe). */
  desktopWindowsS3Key: process.env.DESKTOP_WINDOWS_S3_KEY?.trim() ?? "",
  desktopWindowsVersion: process.env.DESKTOP_WINDOWS_VERSION?.trim() || "1.0.0",
  desktopWindowsReleasedAt: process.env.DESKTOP_WINDOWS_RELEASED_AT?.trim() ?? "",
  desktopWindowsMinOs: process.env.DESKTOP_WINDOWS_MIN_OS?.trim() || "Windows 10 22H2",
  desktopWindowsSha256: process.env.DESKTOP_WINDOWS_SHA256?.trim() ?? "",
  desktopWindowsFileBytes: Math.max(
    0,
    Number.parseInt(process.env.DESKTOP_WINDOWS_FILE_BYTES ?? "0", 10) || 0,
  ),
  desktopWindowsArtifactName: process.env.DESKTOP_WINDOWS_ARTIFACT_NAME?.trim() || "RapidCortexSetup.exe",
  desktopDownloadUrlTtlSeconds: Math.min(
    3600,
    Math.max(60, Number.parseInt(process.env.DESKTOP_DOWNLOAD_URL_TTL_SECONDS ?? "300", 10) || 300),
  ),
  monetizationPlansTable: process.env.MONETIZATION_PLANS_TABLE?.trim() ?? "",
  monetizationAddOnsTable: process.env.MONETIZATION_ADDONS_TABLE?.trim() ?? "",
  agencySubscriptionsTable: process.env.AGENCY_SUBSCRIPTIONS_TABLE?.trim() ?? "",
  usageMetersTable: process.env.USAGE_METERS_TABLE?.trim() ?? "",
  monetizationInvoicesTable: process.env.MONETIZATION_INVOICES_TABLE?.trim() ?? "",
  billingAuditEventsTable: process.env.BILLING_AUDIT_EVENTS_TABLE?.trim() ?? "",
  salesLeadsTable: process.env.SALES_LEADS_TABLE?.trim() ?? "",
  /** Web-form + RC Admin ticket board (separate from phone-line rc-support-calls). */
  ticketsTable: process.env.TICKETS_TABLE?.trim() ?? "",
  enableSupportForm: featureEnabled("ENABLE_SUPPORT_FORM"),
  supportEmail: process.env.SUPPORT_EMAIL?.trim() || "support@nexcortiq.us",
  supportFromEmail: process.env.FROM_EMAIL?.trim() || "info@nexcortiq.us",
  supportPhone: process.env.SUPPORT_PHONE?.trim() || "",
  /** RC Admin Contacts address book (companies + persons). */
  contactCompaniesTable: process.env.CONTACT_COMPANIES_TABLE?.trim() ?? "",
  contactPersonsTable: process.env.CONTACT_PERSONS_TABLE?.trim() ?? "",
  /** RC Admin PSAP Prospect CRM — national outbound registry. */
  psapProspectsTable: process.env.PSAP_PROSPECTS_TABLE?.trim() ?? "",
  enablePsapProspects: featureEnabled("ENABLE_PSAP_PROSPECTS"),
  /** NexiQ — RC-global sales intelligence (no agencyId scoping). */
  enableRapidIq: featureEnabled("ENABLE_RAPID_IQ"),
  /** Civic-IQ → Claude NexiQ Signals ingest + dashboard panel. Default on when unset. */
  enableNexiqSignals: featureEnabled("ENABLE_NEXIQ_SIGNALS"),
  /** S3 intake bucket → POST /api/signals bridge (Claude scheduled run). Default on when unset. */
  enableNexiqSignalsS3Ingest: featureEnabled("ENABLE_NEXIQ_SIGNALS_S3_INGEST"),
  nexiqSignalsTable: process.env.NEXIQ_SIGNALS_TABLE?.trim() ?? "",
  /** NexiQ Signal Intelligence Pipeline (procurement signals → CRM). Default on when unset. */
  enableNexiQPipeline: featureEnabled("ENABLE_RAPID_IQ_PIPELINE"),
  /** NexiQ sales automation (campaign drafts + Outlook send after approval). Default on when unset. */
  enableSalesAutomation: featureEnabled("ENABLE_SALES_AUTOMATION"),
  /** Sales Portal Tools (email composer + call coach). Default on when unset. */
  enableSalesTools: featureEnabled("ENABLE_SALES_TOOLS"),
  /** RC Admin conference catalog + weekly website refresh. Default on when unset. */
  enableConferences: featureEnabled("ENABLE_CONFERENCES"),
  conferencesTable: process.env.CONFERENCES_TABLE?.trim() ?? "",
  /** Venue/campus → 911 Escalation Bridge. Default on when unset. */
  enableEscalation: featureEnabled("ENABLE_ESCALATION"),
  /** Records Intelligence — AI report writer, NIBRS, RMS push, pre-call context. Default ON when unset. */
  enableRms: featureEnabled("ENABLE_RMS"),
  incidentReportsTable: process.env.INCIDENT_REPORTS_TABLE ?? "",
  rmsVendorSecretArn: process.env.RMS_VENDOR_SECRET_ARN?.trim() ?? "",
  escalationsTable: process.env.ESCALATIONS_TABLE?.trim() ?? "",
  escalationAuditTable: process.env.ESCALATION_AUDIT_TABLE?.trim() ?? "",
  agencyRelationshipsTable: process.env.AGENCY_RELATIONSHIPS_TABLE?.trim() ?? "",
  pushSubscriptionsTable: process.env.PUSH_SUBSCRIPTIONS_TABLE?.trim() ?? "",
  rapidIqOpportunitiesTable: process.env.RAPID_IQ_OPPORTUNITIES_TABLE?.trim() ?? "",
  rapidIqSignalsTable: process.env.RAPID_IQ_SIGNALS_TABLE?.trim() ?? "",
  /** Pipeline signals table — distinct from opportunity-linked RAPID_IQ_SIGNALS_TABLE. */
  rapidIqPipelineSignalsTable: process.env.RAPID_IQ_PIPELINE_SIGNALS_TABLE?.trim() ?? "",
  rapidIqContactsTable: process.env.RAPID_IQ_CONTACTS_TABLE?.trim() ?? "",
  rapidIqSourcesTable: process.env.RAPID_IQ_SOURCES_TABLE?.trim() ?? "",
  rapidIqJurisdictionsTable: process.env.RAPID_IQ_JURISDICTIONS_TABLE?.trim() ?? "",
  rapidIqStateCoverageTable: process.env.RAPID_IQ_STATE_COVERAGE_TABLE?.trim() ?? "",
  rapidIqOrchestratorFunctionName: process.env.RAPID_IQ_ORCHESTRATOR_FUNCTION_NAME?.trim() ?? "",
  rapidIqCollectorsMock:
    process.env.RAPID_IQ_COLLECTORS_MOCK === "true" || process.env.RAPID_IQ_COLLECTORS_MOCK === "1",
  openAiApiKeySecretArn: process.env.OPENAI_API_KEY_SECRET_ARN?.trim() ?? "",
  intelWatchQueueUrl: process.env.INTEL_WATCH_QUEUE_URL?.trim() ?? "",

  /** GSI name for pipeline queries (Scan-first until ~1K leads) [CR-7]. */
  pipelineStageGsiName: process.env.PIPELINE_STAGE_GSI?.trim() || "PipelineStageIndex",
  /** Inside iQ marketing lead capture (pk/sk + unsubscribe tokens). */
  marketingLeadsTable: process.env.MARKETING_LEADS_TABLE?.trim() ?? "",
  /** Careers / ATS applications (PK applicationId). */
  jobApplicationsTable: process.env.JOB_APPLICATIONS_TABLE?.trim() ?? "",
  /** Public job postings (PK postingId; GSIs status-publishedAt, slug). */
  jobPostingsTable: process.env.JOB_POSTINGS_TABLE?.trim() ?? "",
  /** Platform settings (PK settingKey) — hiring Bookings URLs, etc. */
  platformSettingsTable: process.env.PLATFORM_SETTINGS_TABLE?.trim() ?? "",
  /** Private resumes bucket for careers apply uploads. */
  resumesBucket: process.env.RESUMES_BUCKET?.trim() ?? "",
  /** SES From for careers confirmation + status emails. */
  careersFromEmail: process.env.FROM_EMAIL?.trim() || process.env.CAREERS_FROM_EMAIL?.trim() || "careers@nexcortiq.us",
  /** Internal inbox for new job application notifications. */
  careersNotifyEmail: process.env.NOTIFY_EMAIL?.trim() || process.env.CAREERS_NOTIFY_EMAIL?.trim() || "jeff@nexcortiq.us",
  /** Fallback signature name when Cognito claims lack name/email. */
  careersReviewerName: process.env.REVIEWER_NAME?.trim() || "Jeffrey Coleman",
  /** Verified SES From for marketing welcome + team notify; empty skips SES. */
  sesFromEmail: process.env.SES_FROM_EMAIL?.trim() ?? "",
  /** Internal inbox for new Cortex signup notifications. */
  rcTeamNotifyEmail: process.env.RC_TEAM_NOTIFY_EMAIL?.trim() ?? "team@nexcortiq.us",
  /** When true/1, SES send is skipped (local/CI). */
  sesMock: process.env.SES_MOCK === "true" || process.env.SES_MOCK === "1",
  /** Azure app (public) client id for RC Sales Automation Outlook Graph send. */
  get outlookOAuthClientId(): string {
    return process.env.OUTLOOK_OAUTH_CLIENT_ID?.trim() ?? "";
  },
  /** Local/CI client secret; prefer OUTLOOK_OAUTH_CLIENT_SECRET_ARN in Lambda. */
  get outlookOAuthClientSecret(): string {
    return process.env.OUTLOOK_OAUTH_CLIENT_SECRET?.trim() ?? "";
  },
  get outlookOAuthClientSecretArn(): string {
    return process.env.OUTLOOK_OAUTH_CLIENT_SECRET_ARN?.trim() ?? "";
  },
  get outlookOAuthTenant(): string {
    return process.env.OUTLOOK_OAUTH_TENANT?.trim() || "0a85f08a-54a8-43de-bdc1-4ad4e52d3af8";
  },
  get outlookOAuthRedirectUri(): string {
    return (
      process.env.OUTLOOK_OAUTH_REDIRECT_URI?.trim() ||
      "https://app.rapidcortex.us/rc-admin/sales-automation/outlook-callback"
    );
  },
  /** Per-rep Sales Tools Email Composer OAuth callback (must match Azure app redirect). */
  get outlookOAuthPersonalRedirectUri(): string {
    return (
      process.env.OUTLOOK_OAUTH_PERSONAL_REDIRECT_URI?.trim() ||
      "https://app.rapidcortex.us/sales/outlook-callback"
    );
  },
  /** When true/1, Connect Outlook stores a mock mailbox and the send worker logs instead of Graph. */
  get outlookGraphMock(): boolean {
    return process.env.OUTLOOK_GRAPH_MOCK === "true" || process.env.OUTLOOK_GRAPH_MOCK === "1";
  },
  /** Campaign From / reply-to mailbox. Connect Outlook must sign in as this address. */
  get outlookSalesMailbox(): string {
    return process.env.OUTLOOK_SALES_MAILBOX?.trim() || "jeff@nexcortiq.us";
  },
  /** Careers UI + public apply. Default ON when unset. */
  enableHiring: featureEnabled("ENABLE_HIRING"),
  enableInsideTheCortex: featureEnabled("ENABLE_INSIDE_THE_CORTEX"),
  /** Campus Clery ASR workspace (manual entry, import, report). Default on when unset. */
  enableCampusClery: featureEnabled("ENABLE_CAMPUS_CLERY"),
  /** Statutory Clery Act module. Default on when unset. */
  enableCleryModule: featureEnabled("ENABLE_CLERY_MODULE"),
  cleryActTable: process.env.CLERY_ACT_TABLE?.trim() ?? "",
  cleryClassificationMock:
    process.env.CLERY_CLASSIFICATION_MOCK === "true" ||
    process.env.CLERY_CLASSIFICATION_MOCK === "1",
  /** Campus EAP / building checklist library. Default on when unset. */
  enableCampusEap: featureEnabled("ENABLE_CAMPUS_EAP"),
  /** Signed inbound campus security-event webhook. Default on when unset. */
  enableCampusSecurityEvents: featureEnabled("ENABLE_CAMPUS_SECURITY_EVENTS"),
  enableTransitCameras: featureEnabled("ENABLE_TRANSIT_CAMERAS"),
  /**
   * When true/1, `sourceSystem=mock` external sync returns sample Clery rows for local/CI.
   * Real third-party connectors still require credentials (not wired here).
   */
  campusCleryExternalMock:
    process.env.ENABLE_CAMPUS_CLERY_EXTERNAL_MOCK === "true" ||
    process.env.ENABLE_CAMPUS_CLERY_EXTERNAL_MOCK === "1",
  /** Ops SNS (e.g. `OpsAlertsTopic`) — empty skips SNS publish on contact-sales. */
  opsSnsTopicArn: process.env.OPS_ALERTS_TOPIC_ARN?.trim() ?? "",
  /** Verified SES From address for contact-sales; empty skips SES (SNS may still fire). */
  contactFromEmail: process.env.CONTACT_FROM_EMAIL?.trim() ?? "",
  customersTable: process.env.CUSTOMERS_TABLE?.trim() ?? "",
  serviceCatalogTable: process.env.SERVICE_CATALOG_TABLE?.trim() ?? "",
  invoicesTable: process.env.INVOICES_TABLE?.trim() ?? "",
  /** Automated monthly invoices (distinct from Stripe-era INVOICES_TABLE). */
  enableAutomatedInvoices: featureEnabled("ENABLE_AUTOMATED_INVOICES"),
  /** Fail-closed: drafts only until staging/prod go/no-go. */
  autoSendInvoices: featureEnabled("AUTO_SEND_INVOICES", false),
  automatedInvoicesTable: process.env.AUTOMATED_INVOICES_TABLE?.trim() ?? "",
  agencyBillingConfigsTable: process.env.AGENCY_BILLING_CONFIGS_TABLE?.trim() ?? "",
  usageSnapshotsTable: process.env.USAGE_SNAPSHOTS_TABLE?.trim() ?? "",
  billingRunsTable: process.env.BILLING_RUNS_TABLE?.trim() ?? "",
  invoiceItemsTable: process.env.INVOICE_ITEMS_TABLE?.trim() ?? "",
  billingSchedulesTable: process.env.BILLING_SCHEDULES_TABLE?.trim() ?? "",
  paymentRecordsTable: process.env.PAYMENT_RECORDS_TABLE?.trim() ?? "",
  billingAuditLogTable: process.env.BILLING_AUDIT_LOG_TABLE?.trim() ?? "",
  pricingConfigTable: process.env.PRICING_CONFIG_TABLE?.trim() ?? "",
  tenantPricingOverridesTable: process.env.TENANT_PRICING_OVERRIDES_TABLE?.trim() ?? "",
  pricingAuditTable: process.env.PRICING_AUDIT_TABLE?.trim() ?? "",
  billingInvoicesBucket: process.env.BILLING_INVOICES_BUCKET?.trim() ?? "",
  billingPosBucket: process.env.BILLING_POS_BUCKET?.trim() ?? "",
  billingPaymentInstructionsSecretArn:
    process.env.BILLING_PAYMENT_INSTRUCTIONS_SECRET_ARN?.trim() ?? "",
  /**
   * NOT USED at runtime. Billing email sending goes through Lambda IAM role + AWS SES SDK
   * (BillingEmailSender) — no SMTP credentials are ever read. The secret
   * `rapid-cortex/billing/ses-credentials` is retained as a placeholder for a possible future
   * SMTP fallback path. If you remove the secret, also delete this field, the matching SAM
   * parameter (`BillingSesCredentialsSecretArn` in `nested/data-layer-sam.yaml`), and the export
   * in `scripts/env-api-dev.sh`. Do not populate the secret in dev unless wiring SMTP.
   */
  billingSesCredentialsSecretArn:
    process.env.BILLING_SES_CREDENTIALS_SECRET_ARN?.trim() ?? "",
  billingSesSenderEmail: process.env.BILLING_SES_SENDER_EMAIL?.trim() ?? "",
  /**
   * SES configuration set for bounce/complaint event routing.
   * Default: rapid-cortex-transactional-{stage} when DEPLOYMENT_STAGE/STAGE is set.
   */
  sesConfigurationSetName: (() => {
    const explicit = process.env.SES_CONFIGURATION_SET_NAME?.trim();
    if (explicit) return explicit;
    const stage =
      process.env.DEPLOYMENT_STAGE?.trim() ||
      process.env.STAGE?.trim() ||
      process.env.ENVIRONMENT?.trim() ||
      "";
    return stage ? `rapid-cortex-transactional-${stage}` : "";
  })(),
  /**
   * SES configuration set for marketing / campaign mail (open/click tracking).
   * Canonical: nexcortiq-marketing. Do not mix with transactional billing mail.
   */
  sesMarketingConfigurationSetName:
    process.env.SES_MARKETING_CONFIGURATION_SET_NAME?.trim() || "nexcortiq-marketing",
  /**
   * Origin of the public marketing site (absolute logo URLs in HTML email, etc.).
   * Aligns with web `NEXT_PUBLIC_SITE_URL`; defaults to https://www.rapidcortex.us
   */
  publicMarketingSiteOrigin: (() => {
    const DEFAULT = "https://www.rapidcortex.us";
    const raw =
      process.env.NEXT_PUBLIC_SITE_URL?.trim() ??
      process.env.PUBLIC_MARKETING_SITE_URL?.trim() ??
      "";
    if (!raw) return DEFAULT;
    try {
      return new URL(raw).origin;
    } catch {
      return DEFAULT;
    }
  })(),
  /** Cortex SEO Intelligence — empty disables SEO HTTP handlers at runtime. */
  seoIntelligenceTable: process.env.SEO_INTELLIGENCE_TABLE?.trim() ?? "",
  seoToolEnabled: process.env.SEO_TOOL_ENABLED !== "false",
  seoAutoScanEnabled: process.env.SEO_AUTO_SCAN_ENABLED === "true",
  seoAiSuggestionsEnabled: process.env.SEO_AI_SUGGESTIONS_ENABLED !== "false",
  seoMaxFetchBytes: Math.min(
    5_000_000,
    Math.max(50_000, Number.parseInt(process.env.SEO_MAX_FETCH_BYTES ?? "2000000", 10) || 2_000_000),
  ),
  seoFetchTimeoutMs: Math.min(
    60_000,
    Math.max(3000, Number.parseInt(process.env.SEO_FETCH_TIMEOUT_MS ?? "15000", 10) || 15_000),
  ),
  seoMaxBrokenLinkChecks: Math.min(
    100,
    Math.max(5, Number.parseInt(process.env.SEO_MAX_BROKEN_LINK_CHECKS ?? "40", 10) || 40),
  ),
  /** Deception Shield — DynamoDB events table (empty disables admin list repo). */
  deceptionEventsTable: process.env.DECEPTION_EVENTS_TABLE?.trim() ?? "",
  /** Agency CAD integrations (empty disables CAD admin HTTP handlers). */
  cadIntegrationsTable: process.env.CAD_INTEGRATIONS_TABLE?.trim() ?? "",
  activeCallsTable: process.env.ACTIVE_CALLS_TABLE?.trim() ?? "",
  callTransfersTable: process.env.CALL_TRANSFERS_TABLE?.trim() ?? "",
  websocketConnectionsTable: process.env.WEBSOCKET_CONNECTIONS_TABLE?.trim() ?? "",
  /** HTTPS management endpoint for API Gateway WebSocket (no wss:// prefix). */
  websocketApiEndpoint: process.env.WEBSOCKET_API_ENDPOINT?.trim() ?? "",
  /** Per-agency AI feature gate config + audit (pk/sk single-table). */
  agencyAiGateTable: process.env.AGENCY_AI_GATE_TABLE?.trim() ?? "",
  /** Feature flag for AI gate UI/API surface. Default on when unset. */
  enableAiFeatureGate: featureEnabled("ENABLE_AI_FEATURE_GATE"),
  guestAssistSessionSecret: process.env.GUEST_ASSIST_SESSION_SECRET?.trim() ?? "",
  /** Immutable CAD webhook receipts (TTL). */
  cadIncidentsRawTable: process.env.CAD_INCIDENTS_RAW_TABLE?.trim() ?? "",
  /** @deprecated Prefer {@link cadIncidentsRawTable}; legacy normalized CAD rows. */
  cadIncidentsTable: process.env.CAD_INCIDENTS_TABLE?.trim() ?? "",
  cadWebhookRateLimitsTable: process.env.CAD_WEBHOOK_RATE_LIMITS_TABLE?.trim() ?? "",
  cadWebhookIngestQueueUrl: process.env.CAD_WEBHOOK_INGEST_QUEUE_URL?.trim() ?? "",
  /** SNS topic for inbound CAD webhook payloads (HTTP publishes here; SQS subscribes — separate from dispatcher notify topic). */
  cadWebhookIngressTopicArn: process.env.CAD_WEBHOOK_INGRESS_TOPIC_ARN?.trim() ?? "",
  cadWebhookSnsTopicArn: process.env.CAD_WEBHOOK_SNS_TOPIC_ARN?.trim() ?? "",
  /** Short-TTL idempotency cache for `Idempotency-Key` replays (optional). */
  cadWebhookIdempotencyTable: process.env.CAD_WEBHOOK_IDEMPOTENCY_TABLE?.trim() ?? "",
  cadWebhookSecretSalt: process.env.CAD_WEBHOOK_SECRET_SALT?.trim() ?? "",
  /** Public API base URL (no trailing slash) for CAD webhook instructions. */
  cadPublicApiBaseUrl: process.env.CAD_PUBLIC_API_BASE_URL?.trim() ?? "",
  /** When true, CAD write-back HTTP routes accept submissions (otherwise 400). */
  cadWritebackEnabled: featureEnabled("CAD_WRITEBACK_ENABLED", false),
  /** Agency CAD mesh console and share router. Default on. Live vendor writes stay fail-closed. */
  cadMeshEnabled: featureEnabled("ENABLE_CAD_MESH", true),
  /** 13-feature suite (citizens, address intel, mutual aid, MCI, evidence, etc.). Default on. */
  enableFeaturesSuite: featureEnabled("ENABLE_FEATURES_SUITE"),
  citizensTable: process.env.CITIZENS_TABLE?.trim() ?? "",
  addressIntelTable: process.env.ADDRESS_INTEL_TABLE?.trim() ?? "",
  altResponseTable: process.env.ALT_RESPONSE_TABLE?.trim() ?? "",
  coRespondersTable: process.env.CO_RESPONDERS_TABLE?.trim() ?? "",
  mutualAidTable: process.env.MUTUAL_AID_TABLE?.trim() ?? "",
  mciTable: process.env.MCI_TABLE?.trim() ?? "",
  infraTable: process.env.INFRA_TABLE?.trim() ?? "",
  interpreterTable: process.env.INTERPRETER_TABLE?.trim() ?? "",
  evidenceTable: process.env.EVIDENCE_TABLE?.trim() ?? "",
  evidenceBucket: process.env.EVIDENCE_BUCKET?.trim() ?? "",
  preplanBucket: process.env.PREPLAN_BUCKET?.trim() ?? "",
  assessmentTable: process.env.ASSESSMENT_TABLE?.trim() ?? "",
  learningTable: process.env.LEARNING_TABLE?.trim() ?? "",
  publicEventsTable: process.env.PUBLIC_EVENTS_TABLE?.trim() ?? "",
  checkinTable: process.env.CHECKIN_TABLE?.trim() ?? "",
  socialSignalsTable: process.env.SOCIAL_SIGNALS_TABLE?.trim() ?? "",
  panicAlertSnsTopic: process.env.PANIC_ALERT_SNS_TOPIC?.trim() ?? "",
  socialAlertSnsTopic: process.env.SOCIAL_ALERT_SNS_TOPIC?.trim() ?? "",
  /**
   * Scenario Center HTTP (demo seed / QA suite). Fail-closed — must be exactly "true".
   * Never enable on live production (.env-api-dev / app.rapidcortex.us).
   */
  enableScenarioApi: process.env.ENABLE_SCENARIO_API === "true",
  /**
   * CAD-to-CAD event broker. Operational default on when unset.
   * Live vendor HTTP still requires CAD_WRITEBACK_ENABLED; mock is default on.
   */
  enableCadBridge: featureEnabled("ENABLE_CAD_BRIDGE"),
  /**
   * NENA EIDO C2C hub (Southern Software / CentralSquare adapters). Default on when unset.
   * Live partner CAD writes remain fail-closed via CAD_WRITEBACK_ENABLED.
   */
  enableC2cHub: featureEnabled("ENABLE_C2C_HUB"),
  c2cAgenciesTable: process.env.C2C_AGENCIES_TABLE?.trim() ?? "",
  c2cIncidentsTable: process.env.C2C_INCIDENTS_TABLE?.trim() ?? "",
  c2cAuditTable: process.env.C2C_AUDIT_TABLE?.trim() ?? "",
  c2cRulesTable: process.env.C2C_RULES_TABLE?.trim() ?? "",
  c2cAvlTable: process.env.C2C_AVL_TABLE?.trim() ?? "",
  c2cConnectionsTable: process.env.C2C_CONNECTIONS_TABLE?.trim() ?? "",
  c2cHeartbeatsTable: process.env.C2C_HEARTBEATS_TABLE?.trim() ?? "",
  c2cOutboundQueueUrl: process.env.C2C_OUTBOUND_QUEUE_URL?.trim() ?? "",
  c2cInboundQueueUrl: process.env.C2C_INBOUND_QUEUE_URL?.trim() ?? "",
  cadBridgeConfigTable: process.env.CAD_BRIDGE_CONFIG_TABLE?.trim() ?? "",
  cadBridgeSyncTable: process.env.CAD_BRIDGE_SYNC_TABLE?.trim() ?? "",
  cadBridgeLoopGuardTable: process.env.CAD_BRIDGE_LOOP_GUARD_TABLE?.trim() ?? "",
  cadBridgeCircuitBreakerTable: process.env.CAD_BRIDGE_CB_TABLE?.trim() ?? "",
  cadBridgeBufferTable: process.env.CAD_BRIDGE_BUFFER_TABLE?.trim() ?? "",
  cadBridgeAuditTable: process.env.CAD_BRIDGE_AUDIT_TABLE?.trim() ?? "",
  cadBridgeQueueUrl: process.env.CAD_BRIDGE_QUEUE_URL?.trim() ?? "",
  /** Default mock so CI never calls partner CAD APIs. Set CAD_BRIDGE_MOCK=false for live UAT. */
  cadBridgeMock: process.env.CAD_BRIDGE_MOCK !== "false" && process.env.CAD_BRIDGE_MOCK !== "0",
  /**
   * Multi-CAD Connector aggregation layer (`/api/cad-connector/*`). Fail-closed:
   * unset or any value other than true/1 disables the feature.
   */
  enableCadConnector: featureEnabled("ENABLE_CAD_CONNECTOR", false),
  cadConnectorMock:
    process.env.CAD_CONNECTOR_MOCK === "1" || process.env.CAD_CONNECTOR_MOCK === "true",
  cadConnectorsTable: process.env.CAD_CONNECTORS_TABLE?.trim() ?? "",
  cadUnifiedIncidentsTable: process.env.CAD_UNIFIED_INCIDENTS_TABLE?.trim() ?? "",
  cadConnectorWritebacksTable: process.env.CAD_CONNECTOR_WRITEBACKS_TABLE?.trim() ?? "",
  cadConnectorAuditTable: process.env.CAD_CONNECTOR_AUDIT_TABLE?.trim() ?? "",
  cadConnectorKmsKeyId: process.env.CAD_CONNECTOR_KMS_KEY_ID?.trim() ?? "",
  enableVerticalOnboarding: featureEnabled("ENABLE_VERTICAL_ONBOARDING"),
  /**
   * When true (default), write-backs require supervisor/admin approval before vendor HTTP.
   * Set CAD_WRITEBACK_REQUIRES_APPROVAL=false for direct submit.
   */
  cadWritebackRequiresApproval: process.env.CAD_WRITEBACK_REQUIRES_APPROVAL !== "false",
  /** Dynamo table for CAD write-back audit / approval queue. */
  cadWritebackAuditTable: process.env.CAD_WRITEBACK_AUDIT_TABLE?.trim() ?? "",
  /** When true, CAD API poller skips outbound vendor HTTP (dev/CI). */
  cadPollerMock: process.env.CAD_POLLER_MOCK === "1",
  /** Raw CAP alert receipts (TTL). */
  cadCapIncidentsTable: process.env.CAD_CAP_INCIDENTS_TABLE?.trim() ?? "",
  /** GSI on CadIntegrationsTable for FIPS → agency lookup (optional). */
  capFipsGsiName: process.env.CAP_FIPS_GSI_NAME?.trim() || "CapFipsIndex",
  /** When true, process CAP alerts with status=Exercise. */
  capAcceptExercise: process.env.CAP_ACCEPT_EXERCISE === "1" || process.env.CAP_ACCEPT_EXERCISE === "true",
  /** When true, process CAP alerts with status=Test. */
  capAcceptTest: process.env.CAP_ACCEPT_TEST === "1" || process.env.CAP_ACCEPT_TEST === "true",
  /** Adobe Sign async provisioning ledger (`agreementId` PK). */
  pendingProvisionsTable: process.env.PENDING_PROVISIONS_TABLE?.trim() ?? "",
  /** Secrets Manager JSON: clientId, clientSecret, webhookToken. */
  adobeSignCredentialsSecretArn: process.env.ADOBE_SIGN_CREDENTIALS_SECRET_ARN?.trim() ?? "",
  adobeSignWebhookTokenInline: process.env.ADOBE_SIGN_WEBHOOK_TOKEN?.trim() ?? "",
  adobeSignApiBase:
    process.env.ADOBE_SIGN_API_BASE?.trim() || "https://api.na4.adobesign.com/api/rest/v6",
  adobeSignWebhookEnabled: process.env.ADOBE_SIGN_WEBHOOK_ENABLED !== "false",
  adobeSignMock: process.env.ADOBE_SIGN_MOCK === "true",
  rcAdminProvisioningFunctionName: process.env.PROVISIONING_FUNCTION_NAME?.trim() ?? "",
  rcAdminNotificationEmail:
    process.env.RC_ADMIN_NOTIFICATION_EMAIL?.trim() || "rcadmin@appsondemand.net",
  /** QR location registry (`QRLocationsTable`). Empty disables location handlers at runtime. */
  qrLocationsTable: process.env.QR_LOCATIONS_TABLE?.trim() ?? "",
  qrNfcCodesTable: process.env.QR_NFC_CODES_TABLE?.trim() ?? "",
  appBaseUrl: process.env.APP_BASE_URL?.trim() || "https://app.rapidcortex.us",
  /** Unified pricing catalog (global items + agency overrides + audit). Empty disables pricing handlers. */
  pricingTable: process.env.PRICING_TABLE?.trim() ?? "",
  /** Safe & Sound — personal safety devices (mobile app). */
  enableSafeSound: featureEnabled("ENABLE_SAFE_SOUND"),
  safeSoundMock: process.env.SAFE_SOUND_MOCK === "true",
  safeSoundDevicesTable: process.env.SAFE_SOUND_DEVICES_TABLE?.trim() ?? "",
  /** Guardian — wearable emergency detection events (mobile app). */
  enableGuardian: featureEnabled("ENABLE_GUARDIAN"),
  guardianMock: process.env.GUARDIAN_MOCK === "true",
  guardianEventsTable: process.env.GUARDIAN_EVENTS_TABLE?.trim() ?? "",
  /**
   * Response Continuity System (RCS) — silent monitor queue, unit geofence arrival
   * confirmation, audio sentinel, escalation engine, closure gate. Addon `rcs.module`.
   * Empty table names disable RCS HTTP handlers at runtime (local/CI safe).
   */
  enableRcs: featureEnabled("ENABLE_RCS"),
  rcsCallsTable: process.env.RCS_CALLS_TABLE?.trim() ?? "",
  rcsUnitsTable: process.env.RCS_UNITS_TABLE?.trim() ?? "",
  rcsEscalationTable: process.env.RCS_ESCALATION_TABLE?.trim() ?? "",
  /** ARN of the escalation-trigger Lambda (EventBridge Scheduler target). */
  rcsEscalationFunctionArn: process.env.RCS_ESCALATION_FUNCTION_ARN?.trim() ?? "",
  /** IAM role EventBridge Scheduler assumes to invoke the escalation-trigger Lambda. */
  rcsSchedulerRoleArn: process.env.RCS_SCHEDULER_ROLE_ARN?.trim() ?? "",
  /** Optional SNS topic notified when a call escalates (supervisor paging). */
  rcsEscalationSnsTopicArn: process.env.RCS_ESCALATION_SNS_TOPIC_ARN?.trim() ?? "",
  /** Default geofence radius (meters) for unit arrival confirmation. */
  rcsArrivalRadiusMeters: Math.max(
    10,
    Number.parseInt(process.env.RCS_ARRIVAL_RADIUS_METERS ?? "150", 10) || 150,
  ),
  enableMapHospitals: featureEnabled("ENABLE_MAP_HOSPITALS"),
  enableMapEducation: featureEnabled("ENABLE_MAP_EDUCATION"),
  /** GIS Intelligence (discover/import/approve/layers). Default on when unset. */
  enableGis: featureEnabled("ENABLE_GIS"),
  /** When true, ArcGIS discover/import returns fixtures (CI / local). */
  get gisMock(): boolean {
    const v = process.env.GIS_MOCK?.trim().toLowerCase();
    return v === "1" || v === "true";
  },
  get gisDatasetsTable(): string {
    return process.env.GIS_DATASETS_TABLE?.trim() ?? "";
  },
  get alsPlaceIndexName(): string {
    return process.env.ALS_PLACE_INDEX_NAME?.trim() ?? "";
  },
  /**
   * G11 — HERE/Storage index for incident address geocoding where results are
   * persisted to DynamoDB. Falls back to alsPlaceIndexName if unset (safe for
   * non-prod environments where the HERE index may not exist yet).
   */
  get alsStoragePlaceIndexName(): string {
    return process.env.ALS_STORAGE_PLACE_INDEX_NAME?.trim() || process.env.ALS_PLACE_INDEX_NAME?.trim() || "";
  },
  get alsRouteCalculatorName(): string {
    return process.env.ALS_ROUTE_CALCULATOR_NAME?.trim() ?? "";
  },
  get alsGeofenceCollectionName(): string {
    return process.env.ALS_GEOFENCE_COLLECTION_NAME?.trim() ?? "";
  },
  get alsTrackerName(): string {
    return process.env.ALS_TRACKER_NAME?.trim() ?? "";
  },
  /**
   * G03 — AVL device state table (rc-avl-device-state-{stage}).
   * Tracks per-device last-seen/connection status for stale-unit detection.
   * Empty string when the AVL stack has not been deployed yet (write is skipped).
   */
  get avlDeviceStateTable(): string {
    return process.env.AVL_DEVICE_STATE_TABLE?.trim() ?? "";
  },
  /**
   * Default ON (mock) when unset so local/CI never call ALS. Deployed stacks set false.
   * Getter so tests and post-hydrate env updates are visible.
   */
  get alsLocationMock(): boolean {
    return process.env.ALS_LOCATION_MOCK !== "false" && process.env.ALS_LOCATION_MOCK !== "0";
  },
  /** NexCortiQ Loadout — API provisioning, metering, and invoicing. Default on when unset. */
  enableLoadout: featureEnabled("ENABLE_LOADOUT"),
  /** NexiQ Intelligence Pipeline (collector/processor/API). Default on when unset. */
  enableNexiqIntel: featureEnabled("ENABLE_NEXIQ_INTEL"),
  loadoutSubscriptionsTable: process.env.LOADOUT_SUBSCRIPTIONS_TABLE?.trim() ?? "",
  loadoutApiKeysTable: process.env.LOADOUT_API_KEYS_TABLE?.trim() ?? "",
  loadoutUsageTable: process.env.LOADOUT_USAGE_TABLE?.trim() ?? "",
  loadoutInvoicesTable: process.env.LOADOUT_INVOICES_TABLE?.trim() ?? "",

  // ── G08 — NEXCORTIQ_GATEWAY_BUS ─────────────────────────────────────────────
  /**
   * Cross-product EventBridge bus name.  Set by AppSamEventBusStack output GatewayBusName.
   * Empty string when the event bus stack has not been deployed yet; callers should
   * skip PutEvents rather than throw when this is empty.
   */
  get nexcortiqGatewayBusName(): string {
    return process.env.NEXCORTIQ_GATEWAY_BUS?.trim() ?? "";
  },

  // ── Live Assist ─────────────────────────────────────────────────────────────
  /** Default ON when unset — operational flags default on. */
  enableLiveAssist: featureEnabled("ENABLE_LIVE_ASSIST"),
  liveAssistProvidersTable: process.env.LIVE_ASSIST_PROVIDERS_TABLE?.trim() ?? "",
  liveAssistDevicesTable:   process.env.LIVE_ASSIST_DEVICES_TABLE?.trim() ?? "",
  liveAssistSessionsTable:  process.env.LIVE_ASSIST_SESSIONS_TABLE?.trim() ?? "",
  liveAssistCoachingTable:  process.env.LIVE_ASSIST_COACHING_TABLE?.trim() ?? "",
  liveAssistEventsTable:    process.env.LIVE_ASSIST_EVENTS_TABLE?.trim() ?? "",

  // ── NexCort iQ Translate — ASL Gateway ──────────────────────────────────────
  enableAslTranslation: featureEnabled("ENABLE_ASL_TRANSLATION"),
  /** Fail-closed global kill switch for automated ASL unless explicitly enabled. */
  enableAslAutomated: featureEnabled("ENABLE_ASL_AUTOMATED", false),
  /** Fail-closed global emergency automated ASL override (always false unless explicitly enabled). */
  enableAslEmergencyAutomated: featureEnabled("ENABLE_ASL_EMERGENCY_AUTOMATED", false),
  /** Mock mode for local/CI tests ONLY; never enabled as production interpretation provider. */
  get aslMock(): boolean {
    return process.env.ASL_MOCK === "true" || process.env.ASL_MOCK === "1";
  },
  get aslTable(): string {
    return process.env.ASL_TABLE?.trim() ?? "";
  },
  get aslMediaBucket(): string {
    return process.env.ASL_MEDIA_BUCKET?.trim() ?? "";
  },
  get aslPublicTokenSecretArn(): string {
    return process.env.ASL_PUBLIC_TOKEN_SECRET_ARN?.trim() ?? "";
  },
  get signSpeakV1SecretArn(): string {
    return process.env.SIGN_SPEAK_V1_SECRET_ARN?.trim() ?? "";
  },
  get signSpeakLegacySecretArn(): string {
    return process.env.SIGN_SPEAK_LEGACY_SECRET_ARN?.trim() ?? "";
  },
  get signSpeakBaseUrl(): string {
    return process.env.SIGN_SPEAK_BASE_URL?.trim() || "https://api.sign-speak.com";
  },
  get sorensonSecretArn(): string {
    return process.env.SORENSON_VRI_SECRET_ARN?.trim() ?? "";
  },
  get sorensonWebhookSecretArn(): string {
    return process.env.SORENSON_WEBHOOK_SECRET_ARN?.trim() ?? "";
  },
  get sorensonModeDefault(): string {
    return process.env.SORENSON_INTEGRATION_MODE?.trim() || "NOT_CONFIGURED";
  },
  get aslVendorTimeoutMs(): number {
    return Math.max(1000, Number.parseInt(process.env.ASL_VENDOR_TIMEOUT_MS ?? "12000", 10) || 12000);
  },
};
