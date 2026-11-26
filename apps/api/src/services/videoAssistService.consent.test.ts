import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { store, auditCreateMock, incidentGetMock } = vi.hoisted(() => ({
  store: new Map<string, Record<string, unknown>>(),
  auditCreateMock: vi.fn(),
  incidentGetMock: vi.fn(),
}));

vi.mock("../repositories/videoAssistRepository.js", () => ({
  VideoAssistRepository: class {
    async put(item: Record<string, unknown>) {
      store.set(String(item.sessionId), structuredClone(item));
    }
    async get(sessionId: string, agencyId?: string) {
      const row = store.get(sessionId);
      if (!row) return null;
      if (agencyId && row.agencyId !== agencyId) return null;
      return structuredClone(row);
    }
    async getByTokenHash(tokenHash: string) {
      const row = [...store.values()].find((r) => r.tokenHash === tokenHash);
      return row ? structuredClone(row) : null;
    }
    async listByIncident() {
      return [];
    }
  },
}));

vi.mock("../repositories/auditRepository.js", () => ({
  AuditRepository: class {
    create = auditCreateMock;
  },
}));

vi.mock("../repositories/incidentRepository.js", () => ({
  IncidentRepository: class {
    get = incidentGetMock;
  },
}));

vi.mock("../lib/videoAssistSms.js", () => ({
  sendVideoAssistSms: vi.fn(),
  videoAssistSmsFailureMessage: vi.fn(),
}));

vi.mock("../lib/webrtcIceServers.js", () => ({
  resolveWebRtcIceServers: vi.fn(async () => []),
  assertVideoAssistIceReady: vi.fn(),
  isCustomIceConfigured: vi.fn(() => false),
}));

import { env } from "../lib/env.js";
import { VideoAssistService, sdpOffersAudio } from "./videoAssistService.js";

const TOKEN = "caller-opaque-token-abcdefghijklmnopqrstuv";
const SESSION_ID = "vas_1";
const INCIDENT_ID = "inc_1";
const VIDEO_ONLY_OFFER = "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=sendonly\r\n";
const AUDIO_VIDEO_OFFER = `${VIDEO_ONLY_OFFER}m=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=sendonly\r\n`;

const dispatcher = { userId: "disp-1", agencyId: "agency-a", role: "dispatcher" } as never;
const otherAgencyDispatcher = { userId: "disp-2", agencyId: "agency-b", role: "dispatcher" } as never;

function seedSession(overrides: Record<string, unknown> = {}) {
  const now = new Date().toISOString();
  store.set(SESSION_ID, {
    sessionId: SESSION_ID,
    tokenHash: createHash("sha256").update(TOKEN, "utf8").digest("hex"),
    agencyId: "agency-a",
    incidentId: INCIDENT_ID,
    status: "opened",
    callerPhoneE164: "+15551234567",
    expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    createdAt: now,
    updatedAt: now,
    allowMicrophone: true,
    iceCaller: [],
    iceDispatcher: [],
    events: [],
    ...overrides,
  });
}

async function consent(svc: VideoAssistService, body: Record<string, unknown> = {}) {
  return svc.recordConsent(TOKEN, { acknowledged: true, consentVideo: true, ...body });
}

describe("VideoAssistService consent enforcement", () => {
  beforeEach(() => {
    store.clear();
    auditCreateMock.mockReset();
    auditCreateMock.mockResolvedValue(undefined);
    incidentGetMock.mockReset();
    incidentGetMock.mockResolvedValue({ incidentId: INCIDENT_ID, agencyId: "agency-a" });
    env.videoAssistTable = "video-assist-table";
    seedSession();
  });

  describe("before consent is recorded", () => {
    it("rejects a caller offer and does not store it", async () => {
      const svc = new VideoAssistService();
      await expect(
        svc.postCallerSignal(TOKEN, { kind: "caller-offer", sdp: VIDEO_ONLY_OFFER }),
      ).rejects.toThrow("CONSENT_REQUIRED");
      expect(store.get(SESSION_ID)?.callerOfferSdp).toBeUndefined();
    });

    it("rejects caller ICE candidates", async () => {
      const svc = new VideoAssistService();
      await expect(
        svc.postCallerSignal(TOKEN, { kind: "ice-caller", candidate: "{\"candidate\":\"x\"}" }),
      ).rejects.toThrow("CONSENT_REQUIRED");
      expect(store.get(SESSION_ID)?.iceCaller).toEqual([]);
    });

    it("rejects a dispatcher answer", async () => {
      const svc = new VideoAssistService();
      await expect(
        svc.postDispatcherSignal(INCIDENT_ID, SESSION_ID, dispatcher, {
          kind: "dispatcher-answer",
          sdp: VIDEO_ONLY_OFFER,
        }),
      ).rejects.toThrow("CONSENT_REQUIRED");
      expect(store.get(SESSION_ID)?.dispatcherAnswerSdp).toBeUndefined();
    });

    it("rejects dispatcher ICE candidates", async () => {
      const svc = new VideoAssistService();
      await expect(
        svc.postDispatcherSignal(INCIDENT_ID, SESSION_ID, dispatcher, {
          kind: "ice-dispatcher",
          candidate: "{\"candidate\":\"x\"}",
        }),
      ).rejects.toThrow("CONSENT_REQUIRED");
    });

    it("refuses to mark the stream live", async () => {
      const svc = new VideoAssistService();
      await expect(svc.markLiveFromDispatcher(INCIDENT_ID, SESSION_ID, dispatcher)).rejects.toThrow(
        "CONSENT_REQUIRED",
      );
      expect(store.get(SESSION_ID)?.status).toBe("opened");
    });

    it("still lets the caller open the link and end the session", async () => {
      const svc = new VideoAssistService();
      await expect(svc.recordOpened(TOKEN)).resolves.toBeDefined();
      await expect(svc.endCaller(TOKEN)).resolves.toMatchObject({ status: "ended" });
    });
  });

  describe("recording consent", () => {
    it("stores camera consent, notice version and audit details", async () => {
      const svc = new VideoAssistService();
      await consent(svc, { noticeVersion: "2026-11-25.1" });
      const row = store.get(SESSION_ID)!;
      expect(row.consentAt).toEqual(expect.any(String));
      expect(row.consentVideo).toBe(true);
      expect(row.consentAudio).toBe(false);
      expect(row.consentNoticeVersion).toBe("2026-11-25.1");
      expect(auditCreateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: "caller:consent",
          details: expect.objectContaining({
            consentVideo: true,
            consentAudio: false,
            noticeVersion: "2026-11-25.1",
          }),
        }),
      );
    });

    it("marks legacy acknowledged-only consents as unversioned", async () => {
      const svc = new VideoAssistService();
      await svc.recordConsent(TOKEN, { acknowledged: true });
      expect(store.get(SESSION_ID)?.consentNoticeVersion).toBe("unversioned");
    });

    it("records microphone consent separately when the agency allows audio", async () => {
      const svc = new VideoAssistService();
      await consent(svc, { consentAudio: true });
      expect(store.get(SESSION_ID)?.consentAudio).toBe(true);
    });

    it("ignores microphone consent when the agency disallows audio", async () => {
      store.set(SESSION_ID, { ...store.get(SESSION_ID)!, allowMicrophone: false });
      const svc = new VideoAssistService();
      await consent(svc, { consentAudio: true });
      expect(store.get(SESSION_ID)?.consentAudio).toBe(false);
    });

    it("rejects an explicit refusal of camera consent", async () => {
      const svc = new VideoAssistService();
      await expect(
        svc.recordConsent(TOKEN, { acknowledged: true, consentVideo: false }),
      ).rejects.toThrow(/^VALIDATION:/);
      expect(store.get(SESSION_ID)?.consentAt).toBeUndefined();
    });

    it("rejects consent without acknowledgement", async () => {
      const svc = new VideoAssistService();
      await expect(svc.recordConsent(TOKEN, { consentVideo: true })).rejects.toThrow(/^VALIDATION:/);
    });

    it("exposes consent state to the dispatcher", async () => {
      const svc = new VideoAssistService();
      await consent(svc, { consentAudio: true });
      const session = await svc.getDispatcherSession(INCIDENT_ID, SESSION_ID, dispatcher);
      expect(session).toMatchObject({ consentVideo: true, consentAudio: true });
      expect(session.consentAt).toEqual(expect.any(String));
    });
  });

  describe("after consent", () => {
    it("accepts a video-only offer and ICE candidates", async () => {
      const svc = new VideoAssistService();
      await consent(svc);
      const out = await svc.postCallerSignal(TOKEN, { kind: "caller-offer", sdp: VIDEO_ONLY_OFFER });
      expect(out.callerOfferSdp).toBe(VIDEO_ONLY_OFFER);
      await expect(
        svc.postCallerSignal(TOKEN, { kind: "ice-caller", candidate: "{\"candidate\":\"x\"}" }),
      ).resolves.toBeDefined();
    });

    it("rejects an offer that carries audio when the caller did not consent to the microphone", async () => {
      const svc = new VideoAssistService();
      await consent(svc, { consentAudio: false });
      await expect(
        svc.postCallerSignal(TOKEN, { kind: "caller-offer", sdp: AUDIO_VIDEO_OFFER }),
      ).rejects.toThrow("AUDIO_CONSENT_REQUIRED");
      expect(store.get(SESSION_ID)?.callerOfferSdp).toBeUndefined();
    });

    it("accepts an audio offer when the caller consented to the microphone", async () => {
      const svc = new VideoAssistService();
      await consent(svc, { consentAudio: true });
      const out = await svc.postCallerSignal(TOKEN, { kind: "caller-offer", sdp: AUDIO_VIDEO_OFFER });
      expect(out.callerOfferSdp).toBe(AUDIO_VIDEO_OFFER);
    });

    it("lets the dispatcher answer and mark the stream live", async () => {
      const svc = new VideoAssistService();
      await consent(svc);
      await svc.postDispatcherSignal(INCIDENT_ID, SESSION_ID, dispatcher, {
        kind: "dispatcher-answer",
        sdp: VIDEO_ONLY_OFFER,
      });
      const live = await svc.markLiveFromDispatcher(INCIDENT_ID, SESSION_ID, dispatcher);
      expect(live.status).toBe("live");
    });

    it("rejects dispatcher-only and caller-only signals on the wrong channel", async () => {
      const svc = new VideoAssistService();
      await consent(svc);
      await expect(
        svc.postCallerSignal(TOKEN, { kind: "dispatcher-answer", sdp: VIDEO_ONLY_OFFER }),
      ).rejects.toThrow("FORBIDDEN_SIGNAL");
      await expect(
        svc.postDispatcherSignal(INCIDENT_ID, SESSION_ID, dispatcher, {
          kind: "caller-offer",
          sdp: VIDEO_ONLY_OFFER,
        }),
      ).rejects.toThrow("FORBIDDEN_SIGNAL");
    });
  });

  describe("caller stop and new sessions", () => {
    it("blocks all signaling and consent after the caller ends sharing", async () => {
      const svc = new VideoAssistService();
      await consent(svc);
      await svc.endCaller(TOKEN);
      await expect(
        svc.postCallerSignal(TOKEN, { kind: "caller-offer", sdp: VIDEO_ONLY_OFFER }),
      ).rejects.toThrow("SESSION_ENDED");
      await expect(
        svc.postDispatcherSignal(INCIDENT_ID, SESSION_ID, dispatcher, {
          kind: "dispatcher-answer",
          sdp: VIDEO_ONLY_OFFER,
        }),
      ).rejects.toThrow("SESSION_ENDED");
      await expect(svc.markLiveFromDispatcher(INCIDENT_ID, SESSION_ID, dispatcher)).rejects.toThrow(
        "SESSION_ENDED",
      );
      await expect(consent(svc)).rejects.toThrow("SESSION_ENDED");
    });

    it("does not carry consent over to another session", async () => {
      const svc = new VideoAssistService();
      await consent(svc);
      store.set("vas_2", {
        ...store.get(SESSION_ID)!,
        sessionId: "vas_2",
        tokenHash: createHash("sha256").update("second-token-abcdefghijklmnopqrstuvwxyz", "utf8").digest("hex"),
        consentAt: undefined,
        consentVideo: undefined,
        consentAudio: undefined,
        consentNoticeVersion: undefined,
      });
      await expect(
        svc.postCallerSignal("second-token-abcdefghijklmnopqrstuvwxyz", {
          kind: "caller-offer",
          sdp: VIDEO_ONLY_OFFER,
        }),
      ).rejects.toThrow("CONSENT_REQUIRED");
    });

    it("rejects expired and canceled sessions", async () => {
      const svc = new VideoAssistService();
      store.set(SESSION_ID, { ...store.get(SESSION_ID)!, expiresAt: "2020-01-01T00:00:00.000Z" });
      await expect(consent(svc)).rejects.toThrow("SESSION_EXPIRED");
      seedSession({ canceledAt: new Date().toISOString(), status: "canceled" });
      await expect(consent(svc)).rejects.toThrow("SESSION_CANCELED");
    });
  });

  describe("tenant isolation", () => {
    it("does not let another agency mark a consented session live", async () => {
      const svc = new VideoAssistService();
      await consent(svc);
      await expect(
        svc.markLiveFromDispatcher(INCIDENT_ID, SESSION_ID, otherAgencyDispatcher),
      ).rejects.toThrow("TENANT_MISMATCH");
      expect(store.get(SESSION_ID)?.status).not.toBe("live");
    });
  });
});

describe("sdpOffersAudio", () => {
  it("detects an active audio section", () => {
    expect(sdpOffersAudio(AUDIO_VIDEO_OFFER)).toBe(true);
  });

  it("ignores video-only SDP and rejected (port 0) audio sections", () => {
    expect(sdpOffersAudio(VIDEO_ONLY_OFFER)).toBe(false);
    expect(sdpOffersAudio(`${VIDEO_ONLY_OFFER}m=audio 0 UDP/TLS/RTP/SAVPF 111\r\n`)).toBe(false);
  });
});
