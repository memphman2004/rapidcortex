import type {
  AslAnnouncement,
  AslEmergencyClassification,
  AslPolicyUpdateInput,
  AslProductSurface,
  AslProviderConfigPatchInput,
  AslProviderHealthStatus,
  AslPublicCallerView,
  AslSession,
  AslSessionMode,
  AslTenantPolicy,
  AslTenantProviderConfig,
  AslTranscriptSegment,
  AslUsagePeriodSummary,
} from "rapid-cortex-shared";

async function parseJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text || `HTTP ${res.status}` };
  }
  if (!res.ok) {
    const errObj = data as { error?: string; code?: string; accessibilityAlternatives?: string[] };
    const err = new Error(errObj.error || `Request failed (${res.status})`) as Error & {
      code?: string;
      statusCode?: number;
      accessibilityAlternatives?: string[];
    };
    err.code = errObj.code;
    err.statusCode = res.status;
    err.accessibilityAlternatives = errObj.accessibilityAlternatives;
    throw err;
  }
  return data as T;
}

export const aslClientApi = {
  async createSession(input: {
    surface: AslProductSurface;
    emergencyClassification: AslEmergencyClassification;
    mode?: AslSessionMode;
    incidentId?: string;
    callAssistSessionId?: string;
    visionSessionId?: string;
    campusCode?: string;
    venueCode?: string;
    transitCode?: string;
    hospitalId?: string;
    isMinorParticipant?: boolean;
    issuePublicCallerLink?: boolean;
  }) {
    const res = await fetch("/api/asl/sessions", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    return parseJson<{ session: AslSession; publicCallerToken?: string; publicCallerUrl?: string }>(res);
  },

  async listSessions() {
    const res = await fetch("/api/asl/sessions", { credentials: "include" });
    return parseJson<{ sessions: AslSession[] }>(res);
  },

  async getSession(sessionId: string) {
    const res = await fetch(`/api/asl/sessions/${encodeURIComponent(sessionId)}`, {
      credentials: "include",
    });
    return parseJson<{ session: AslSession }>(res);
  },

  async getTranscript(sessionId: string) {
    const res = await fetch(`/api/asl/sessions/${encodeURIComponent(sessionId)}/transcript`, {
      credentials: "include",
    });
    return parseJson<{ sessionId: string; segments: AslTranscriptSegment[] }>(res);
  },

  async recordConsent(
    sessionId: string,
    body: {
      granted: boolean;
      subjectType: "adult" | "minor_with_guardian" | "proxy_emergency_accessibility";
      consentMethod: "caller_web" | "guardian_signed" | "staff_verbal_logged" | "declined";
      disclosedAiGeneratedNotice?: boolean;
      disclosedNoModelTraining?: boolean;
    },
  ) {
    const res = await fetch(`/api/asl/sessions/${encodeURIComponent(sessionId)}/consent`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return parseJson<{ session: AslSession }>(res);
  },

  async recognize(
    sessionId: string,
    body: { videoUrl?: string; videoBase64?: string; durationSeconds?: number; hint?: string },
  ) {
    const res = await fetch(`/api/asl/sessions/${encodeURIComponent(sessionId)}/recognize`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, signLanguage: "ase", language: "en" }),
    });
    return parseJson<{
      session: AslSession;
      segment?: AslTranscriptSegment;
      batchPending?: boolean;
      batchId?: string;
      escalationRecommended: boolean;
      escalationReasons: string[];
    }>(res);
  },

  async generateAvatar(
    sessionId: string,
    body: { text: string; identity?: "MALE" | "FEMALE"; userConfirmedAction?: boolean },
  ) {
    const res = await fetch(`/api/asl/sessions/${encodeURIComponent(sessionId)}/generate`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return parseJson<{
      session: AslSession;
      segment?: AslTranscriptSegment;
      batchPending?: boolean;
      batchId?: string;
      videoBase64Preview?: string;
    }>(res);
  },

  async processSpeech(
    sessionId: string,
    body: {
      mode: "asl_to_speech" | "speech_to_asl";
      videoBase64?: string;
      videoUrl?: string;
      audioBase64?: string;
      spokenEnglishText?: string;
      identity?: "MALE" | "FEMALE";
      approveAudioInjection?: boolean;
    },
  ) {
    const res = await fetch(`/api/asl/sessions/${encodeURIComponent(sessionId)}/speech`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return parseJson<{
      mode: string;
      session: AslSession;
      segment?: AslTranscriptSegment;
      speech?: { audioUrl?: string; aiSynthesizedSpeechNotice: string; engine: string; isMock: boolean };
    }>(res);
  },

  async prepareStream(sessionId: string, transport: "websocket" | "webrtc") {
    const res = await fetch(`/api/asl/sessions/${encodeURIComponent(sessionId)}/stream`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "init", transport }),
    });
    return parseJson<{
      sessionId: string;
      mediation: {
        transport: "websocket" | "webrtc";
        gatewayMediated: boolean;
        sessionHandle: string;
        vendorEndpointHint: string;
        signalingNote: string;
        isMock: boolean;
      };
    }>(res);
  },

  async interpreterAction(
    sessionId: string,
    body: {
      action: "request" | "connect" | "cancel" | "end" | "reconnect";
      urgency?: "routine" | "urgent" | "emergency";
      authorizeDataTransmission?: boolean;
      reason?: string;
    },
  ) {
    const res = await fetch(`/api/asl/sessions/${encodeURIComponent(sessionId)}/interpreter`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "sorenson", ...body }),
    });
    return parseJson<{ session: AslSession }>(res);
  },

  async escalate(
    sessionId: string,
    body: {
      reason: string;
      urgency?: "urgent" | "emergency";
      authorizeInterpreterDataShare?: boolean;
    },
  ) {
    const res = await fetch(`/api/asl/sessions/${encodeURIComponent(sessionId)}/escalate`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ preserveOriginalSession: true, ...body }),
    });
    return parseJson<{ session: AslSession }>(res);
  },

  async sendTextFallback(
    sessionId: string,
    body: { speaker: "deaf_user" | "agency_staff" | "human_interpreter"; text: string },
  ) {
    const res = await fetch(`/api/asl/sessions/${encodeURIComponent(sessionId)}/text`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, confirmedByUser: true }),
    });
    return parseJson<{ segment: AslTranscriptSegment }>(res);
  },

  async terminateSession(sessionId: string) {
    const res = await fetch(`/api/asl/sessions/${encodeURIComponent(sessionId)}`, {
      method: "DELETE",
      credentials: "include",
    });
    return parseJson<{ session: AslSession }>(res);
  },

  async getProvidersStatus(agencyId?: string) {
    const qs = agencyId ? `?agencyId=${encodeURIComponent(agencyId)}` : "";
    const res = await fetch(`/api/asl/providers/status${qs}`, { credentials: "include" });
    return parseJson<{ agencyId: string; providers: AslProviderHealthStatus[] }>(res);
  },

  async getUsage(agencyId?: string, period?: string) {
    const params = new URLSearchParams();
    if (agencyId) params.set("agencyId", agencyId);
    if (period) params.set("period", period);
    const qs = params.toString() ? `?${params.toString()}` : "";
    const res = await fetch(`/api/asl/usage${qs}`, { credentials: "include" });
    return parseJson<{ usage: AslUsagePeriodSummary }>(res);
  },

  async getPolicy(agencyId?: string) {
    const qs = agencyId ? `?agencyId=${encodeURIComponent(agencyId)}` : "";
    const res = await fetch(`/api/asl/admin/policy${qs}`, { credentials: "include" });
    return parseJson<{ policy: AslTenantPolicy }>(res);
  },

  async updatePolicy(input: AslPolicyUpdateInput) {
    const res = await fetch("/api/asl/admin/policy", {
      method: "PUT",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    return parseJson<{ policy: AslTenantPolicy }>(res);
  },

  async getProviderConfig(agencyId?: string) {
    const qs = agencyId ? `?agencyId=${encodeURIComponent(agencyId)}` : "";
    const res = await fetch(`/api/asl/admin/providers${qs}`, { credentials: "include" });
    return parseJson<{ config: AslTenantProviderConfig }>(res);
  },

  async updateProviderConfig(input: AslProviderConfigPatchInput) {
    const res = await fetch("/api/asl/admin/providers", {
      method: "PUT",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    return parseJson<{ config: AslTenantProviderConfig }>(res);
  },

  async listAnnouncements() {
    const res = await fetch("/api/asl/announcements", { credentials: "include" });
    return parseJson<{ announcements: AslAnnouncement[] }>(res);
  },

  async createAnnouncement(body: {
    surface: "campus" | "k12" | "venue" | "transit";
    title: string;
    englishText: string;
  }) {
    const res = await fetch("/api/asl/announcements", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, submitForValidation: true }),
    });
    return parseJson<{ announcement: AslAnnouncement }>(res);
  },

  async approveAnnouncement(announcementId: string, body: { approved: boolean; generateAvatar: boolean }) {
    const res = await fetch(`/api/asl/announcements/${encodeURIComponent(announcementId)}/approve`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return parseJson<{ announcement: AslAnnouncement }>(res);
  },

  async getPublicCallerSession(token: string) {
    const res = await fetch(`/api/public/asl/sessions/${encodeURIComponent(token)}`);
    return parseJson<{ session: AslPublicCallerView }>(res);
  },

  async postPublicCallerAction(
    token: string,
    body: {
      action: "consent" | "text_message" | "recognize_clip" | "request_interpreter";
      consent?: {
        granted: boolean;
        subjectType: "adult" | "minor_with_guardian" | "proxy_emergency_accessibility";
        consentMethod: "caller_web" | "guardian_signed" | "staff_verbal_logged" | "declined";
        disclosedAiGeneratedNotice?: boolean;
        disclosedNoModelTraining?: boolean;
      };
      text?: string;
      videoBase64?: string;
      urgency?: "routine" | "urgent" | "emergency";
    },
  ) {
    const res = await fetch(`/api/public/asl/sessions/${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return parseJson<{ session: AslPublicCallerView }>(res);
  },
};
