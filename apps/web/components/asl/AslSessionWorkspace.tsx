"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Camera,
  CheckCircle2,
  Copy,
  ExternalLink,
  Hand,
  MessageSquareText,
  PhoneForwarded,
  Power,
  ShieldAlert,
  UserCheck,
  Volume2,
  XCircle,
} from "lucide-react";
import type {
  AslEmergencyClassification,
  AslProductSurface,
  AslProviderHealthStatus,
  AslSession,
  AslTranscriptSegment,
} from "rapid-cortex-shared";
import { isAslTranslationUiEnabled } from "@/lib/runtime-flags";
import { aslClientApi } from "./AslClientApi";
import { AslAnnouncementsPanel } from "./AslAnnouncementsPanel";

export interface AslSessionWorkspaceProps {
  surface: AslProductSurface;
  defaultClassification?: AslEmergencyClassification;
  incidentId?: string;
  callAssistSessionId?: string;
  visionSessionId?: string;
  campusCode?: string;
  venueCode?: string;
  transitCode?: string;
  hospitalId?: string;
  /** Compact layout for embedding inside Dispatch / Rapid Vision / Responder panels. */
  compact?: boolean;
  heading?: string;
}

const SURFACE_LABELS: Record<AslProductSurface, string> = {
  psap_cad: "PSAP & CAD Dispatch",
  iq_vision: "iQ Vision Authorized Live Video",
  ivorie: "Ivorie / NexCort Connect",
  field: "Field Responder Mobile / Face-to-Face",
  campus: "NexCort iQ Campus",
  k12: "K-12 School Safety",
  venue: "NexCort iQ Venue",
  transit: "NexCort iQ Transit",
  hospital: "Hospital Routing",
  rc_translate: "NexCort iQ Translate Studio",
};

function statusBadgeProps(state: AslSession["state"]) {
  switch (state) {
    case "ACTIVE":
      return { label: "ACTIVE", icon: CheckCircle2, cls: "border-emerald-500/60 bg-emerald-950/50 text-emerald-200" };
    case "AWAITING_INTERPRETER":
    case "ESCALATING":
    case "CONNECTING":
    case "RECONNECTING":
      return { label: state.replace(/_/g, " "), icon: PhoneForwarded, cls: "border-amber-500/60 bg-amber-950/50 text-amber-200" };
    case "AWAITING_CONSENT":
    case "AWAITING_AUTHORIZATION":
      return { label: state.replace(/_/g, " "), icon: ShieldAlert, cls: "border-sky-500/60 bg-sky-950/50 text-sky-200" };
    case "DEGRADED":
    case "FAILED":
      return { label: state, icon: AlertTriangle, cls: "border-rose-500/60 bg-rose-950/50 text-rose-200" };
    default:
      return { label: state, icon: XCircle, cls: "border-slate-600 bg-slate-900 text-slate-300" };
  }
}

export function AslSessionWorkspace(props: AslSessionWorkspaceProps) {
  const uiEnabled = isAslTranslationUiEnabled();
  const headingId = useId();
  const [session, setSession] = useState<AslSession | null>(null);
  const [publicUrl, setPublicUrl] = useState<string | null>(null);
  const [segments, setSegments] = useState<AslTranscriptSegment[]>([]);
  const [providers, setProviders] = useState<AslProviderHealthStatus[]>([]);
  const [classification, setClassification] = useState<AslEmergencyClassification>(
    props.defaultClassification ?? (props.surface === "ivorie" ? "non_emergency" : "non_emergency"),
  );
  const [isMinor, setIsMinor] = useState(props.surface === "k12");
  const [aslLanguage, setAslLanguage] = useState<"ase">("ase");
  const [avatarIdentity, setAvatarIdentity] = useState<"FEMALE" | "MALE">("FEMALE");
  const [avatarText, setAvatarText] = useState("");
  const [avatarPreviewUrl, setAvatarPreviewUrl] = useState<string | null>(null);
  const [confirmConsequential, setConfirmConsequential] = useState(false);
  const [textDraft, setTextDraft] = useState("");
  const [authorizeSorensonData, setAuthorizeSorensonData] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraQuality, setCameraQuality] = useState<string>("Camera not initialized");
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<{
    message: string;
    alternatives?: string[];
  } | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const refreshProviders = useCallback(async () => {
    try {
      const res = await aslClientApi.getProvidersStatus();
      setProviders(res.providers);
    } catch {
      /* fail soft */
    }
  }, []);

  useEffect(() => {
    if (!uiEnabled) return;
    void refreshProviders();
  }, [uiEnabled, refreshProviders]);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop();
      streamRef.current = null;
    }
    setCameraReady(false);
    setCameraQuality("Camera stopped");
  }, []);

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  if (!uiEnabled) return null;

  async function enableCamera() {
    setErrorBanner(null);
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setCameraQuality("Camera API unavailable in this browser; accessible text & VRI remain active.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      const track = stream.getVideoTracks()[0];
      const settings = track?.getSettings();
      const w = settings?.width ?? 0;
      const h = settings?.height ?? 0;
      setCameraReady(true);
      setCameraQuality(
        w >= 640 && h >= 480
          ? `Ready (${w}×${h}) — keep hands, upper body, and facial expressions inside frame`
          : `Low resolution (${w}×${h}) — move to brighter lighting and center upper body`,
      );
    } catch {
      setCameraQuality("Camera permission declined — accessible text & human interpreter links remain available.");
    }
  }

  async function handleStartSession() {
    setBusy(true);
    setErrorBanner(null);
    setStatusMessage(null);
    try {
      const res = await aslClientApi.createSession({
        surface: props.surface,
        emergencyClassification: classification,
        incidentId: props.incidentId,
        callAssistSessionId: props.callAssistSessionId,
        visionSessionId: props.visionSessionId,
        campusCode: props.campusCode,
        venueCode: props.venueCode,
        transitCode: props.transitCode,
        hospitalId: props.hospitalId,
        isMinorParticipant: isMinor,
        issuePublicCallerLink: true,
      });
      setSession(res.session);
      setPublicUrl(res.publicCallerUrl ?? null);
      setSegments([]);
      setStatusMessage("ASL accessibility session initialized.");
    } catch (err) {
      const e = err as Error & { accessibilityAlternatives?: string[] };
      setErrorBanner({ message: e.message, alternatives: e.accessibilityAlternatives });
    } finally {
      setBusy(false);
    }
  }

  async function handleGrantConsent(granted: boolean) {
    if (!session) return;
    setBusy(true);
    setErrorBanner(null);
    try {
      const res = await aslClientApi.recordConsent(session.sessionId, {
        granted,
        subjectType: isMinor ? "minor_with_guardian" : "adult",
        consentMethod: granted ? (isMinor ? "guardian_signed" : "staff_verbal_logged") : "declined",
        disclosedAiGeneratedNotice: true,
        disclosedNoModelTraining: true,
      });
      setSession(res.session);
      setStatusMessage(granted ? "Participant consent recorded." : "Consent declined; automated ASL blocked.");
    } catch (err) {
      setErrorBanner({ message: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function handleRecognizeSample() {
    if (!session) return;
    setBusy(true);
    setErrorBanner(null);
    try {
      // Capture current frame or synthetic test payload when camera is off in mock/sandbox testing
      let frameB64 =
        typeof btoa === "function"
          ? btoa("synthetic-asl-frame-sequence")
          : Buffer.from("synthetic-asl-frame-sequence").toString("base64");
      if (videoRef.current && videoRef.current.videoWidth > 0) {
        const canvas = document.createElement("canvas");
        canvas.width = 320;
        canvas.height = 180;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
          frameB64 = canvas.toDataURL("image/jpeg", 0.7).split(",")[1] ?? frameB64;
        }
      }
      const res = await aslClientApi.recognize(session.sessionId, {
        videoBase64: frameB64,
        durationSeconds: 3,
      });
      setSession(res.session);
      if (res.segment) setSegments((prev) => [...prev, res.segment!]);
      if (res.escalationRecommended) {
        setStatusMessage(`Human escalation recommended: ${res.escalationReasons.join(" ")}`);
      }
    } catch (err) {
      const e = err as Error & { accessibilityAlternatives?: string[] };
      setErrorBanner({ message: e.message, alternatives: e.accessibilityAlternatives });
    } finally {
      setBusy(false);
    }
  }

  async function handleGenerateAvatar() {
    if (!session || !avatarText.trim()) return;
    setBusy(true);
    setErrorBanner(null);
    try {
      const res = await aslClientApi.generateAvatar(session.sessionId, {
        text: avatarText.trim(),
        identity: avatarIdentity,
        userConfirmedAction: confirmConsequential,
      });
      setSession(res.session);
      if (res.segment) {
        setSegments((prev) => [...prev, res.segment!]);
        if (res.segment.artifactUrl) setAvatarPreviewUrl(res.segment.artifactUrl);
      }
      setAvatarText("");
    } catch (err) {
      const e = err as Error & { accessibilityAlternatives?: string[] };
      setErrorBanner({ message: e.message, alternatives: e.accessibilityAlternatives });
    } finally {
      setBusy(false);
    }
  }

  async function handleRequestInterpreter(action: "request" | "escalate" | "cancel" | "end") {
    if (!session) return;
    setBusy(true);
    setErrorBanner(null);
    try {
      const res =
        action === "escalate"
          ? await aslClientApi.escalate(session.sessionId, {
              reason: "Operator escalated ASL interaction to qualified human VRI.",
              urgency: classification === "non_emergency" ? "urgent" : "emergency",
              authorizeInterpreterDataShare: authorizeSorensonData,
            })
          : await aslClientApi.interpreterAction(session.sessionId, {
              action,
              urgency: classification === "non_emergency" ? "urgent" : "emergency",
              authorizeDataTransmission: authorizeSorensonData,
            });
      setSession(res.session);
      setStatusMessage(
        `Interpreter state: ${res.session.interpreter?.connectionState ?? "UPDATED"} (${res.session.interpreter?.mode ?? "sorenson"})`,
      );
    } catch (err) {
      const e = err as Error & { accessibilityAlternatives?: string[] };
      setErrorBanner({ message: e.message, alternatives: e.accessibilityAlternatives });
    } finally {
      setBusy(false);
    }
  }

  async function handleSendText() {
    if (!session || !textDraft.trim()) return;
    setBusy(true);
    setErrorBanner(null);
    try {
      const res = await aslClientApi.sendTextFallback(session.sessionId, {
        speaker: "agency_staff",
        text: textDraft.trim(),
      });
      setSegments((prev) => [...prev, res.segment]);
      setTextDraft("");
    } catch (err) {
      setErrorBanner({ message: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function handleTerminate() {
    if (!session) return;
    setBusy(true);
    try {
      const res = await aslClientApi.terminateSession(session.sessionId);
      setSession(res.session);
      stopCamera();
      setStatusMessage("Session terminated; ephemeral media references and caller link revoked.");
    } catch (err) {
      setErrorBanner({ message: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const badge = session ? statusBadgeProps(session.state) : null;
  const BadgeIcon = badge?.icon ?? Hand;
  const sorensonHealth = providers.find((p) => p.providerId === "sorenson");
  const signSpeakHealth = providers.find((p) => p.providerId === "sign_speak");

  return (
    <section
      aria-labelledby={headingId}
      className="rounded-xl border border-slate-700/80 bg-[#0f1117] p-4 text-slate-100 shadow-lg"
    >
      {/* Header + corporate branding */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-3">
        <div>
          <div className="flex items-center gap-2">
            <Hand className="h-5 w-5 text-sky-400" aria-hidden="true" />
            <h2 id={headingId} className="text-base font-semibold text-white">
              {props.heading ?? "NexCort iQ Translate — ASL"}
            </h2>
            <span className="rounded border border-sky-500/40 bg-sky-950/60 px-2 py-0.5 text-[11px] font-medium text-sky-200">
              {SURFACE_LABELS[props.surface]}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">
            NexCort iQ · Intelligence at the Speed of Response · Deaf/HoH Bidirectional Accessibility
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2" aria-live="polite" role="status">
          {badge ? (
            <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${badge.cls}`}>
              <BadgeIcon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Session: {badge.label}</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-300">
              <Hand className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Standby — Fail-Closed</span>
            </span>
          )}
          <label className="flex items-center gap-1.5 text-xs text-slate-300">
            <span>Sign Language</span>
            <select
              aria-label="Sign language selection"
              value={aslLanguage}
              onChange={(e) => setAslLanguage(e.target.value as "ase")}
              className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white focus-visible:outline-2 focus-visible:outline-sky-400"
            >
              <option value="ase">ASL (American Sign Language — ase)</option>
            </select>
          </label>
        </div>
      </div>

      {/* Provider readiness & fail-closed safety banner */}
      <div className="mt-3 grid gap-2 md:grid-cols-2">
        <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-200">Automated ASL (Sign-Speak)</span>
            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-200">
              {signSpeakHealth?.configured ? "ENABLED BY POLICY" : "FAIL-CLOSED / DISABLED"}
            </span>
          </div>
          <p className="mt-1 text-slate-400">
            {signSpeakHealth?.blocker ??
              "AI translations are clearly labeled and NEVER auto-populate CAD facts or replace legal testimony."}
          </p>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-200">Human VRI (Sorenson)</span>
            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-200">
              {session?.interpreter?.connectionState ?? (sorensonHealth?.configured ? "READY" : "AWAITING VENDOR")}
            </span>
          </div>
          <p className="mt-1 text-slate-400">
            {sorensonHealth?.blocker ??
              "Emergency workflows NEVER block waiting on VRI; accessible text & 711/TTY remain available."}
          </p>
        </div>
      </div>

      {/* Session creation bar */}
      {!session && (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-slate-800 bg-slate-900/60 p-3">
          <label className="flex items-center gap-2 text-xs text-slate-300">
            <span>Workflow Classification</span>
            <select
              aria-label="Workflow classification"
              value={classification}
              onChange={(e) => setClassification(e.target.value as AslEmergencyClassification)}
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white focus-visible:outline-2 focus-visible:outline-sky-400"
            >
              <option value="non_emergency">Non-Emergency</option>
              <option value="urgent_ambiguous">Urgent / Ambiguous</option>
              <option value="emergency">Emergency (911 / Life Safety)</option>
            </select>
          </label>
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={isMinor}
              onChange={(e) => setIsMinor(e.target.checked)}
              className="h-4 w-4 rounded border-slate-600 bg-slate-950"
            />
            <span>Minor participant (requires guardian/proxy consent)</span>
          </label>
          <button
            type="button"
            disabled={busy}
            onClick={handleStartSession}
            className="ml-auto inline-flex items-center gap-2 rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-500 focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-50"
          >
            <Hand className="h-4 w-4" aria-hidden="true" />
            <span>Start Approved ASL Session</span>
          </button>
        </div>
      )}

      {/* Alerts */}
      {statusMessage && (
        <div role="status" aria-live="polite" className="mt-3 rounded-lg border border-sky-700/60 bg-sky-950/40 px-3 py-2 text-xs text-sky-100">
          {statusMessage}
        </div>
      )}

      {errorBanner && (
        <div role="alert" className="mt-3 rounded-lg border border-rose-700/70 bg-rose-950/40 px-3 py-2 text-xs text-rose-100">
          <p className="font-semibold">{errorBanner.message}</p>
          {errorBanner.alternatives && (
            <ul className="mt-1 list-disc pl-5 text-rose-200">
              {errorBanner.alternatives.map((alt) => (
                <li key={alt}>{alt}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Active session grid */}
      {session && (
        <div className="mt-4 space-y-4">
          {session.consentRequired && !session.consentGranted && (
            <div className="rounded-lg border border-amber-500/60 bg-amber-950/40 p-3 text-xs text-amber-100">
              <p className="font-semibold">
                Consent Required ({session.isMinorParticipant ? "Minor Participant — Guardian/Proxy Consent" : "Participant Consent"})
              </p>
              <p className="mt-1 text-amber-200/90">
                Before ASL video processing, confirm consent and disclose that AI translations are labeled as automated
                and caller video is NOT used for model training.
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleGrantConsent(true)}
                  className="rounded bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500 focus-visible:outline-2 focus-visible:outline-emerald-300"
                >
                  Record Consent & Activate
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleGrantConsent(false)}
                  className="rounded border border-slate-600 px-3 py-1.5 text-slate-200 hover:bg-slate-800"
                >
                  Decline (Text / Human VRI Only)
                </button>
              </div>
            </div>
          )}

          {/* Share link & session controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/50 px-3 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-slate-300">ID: {session.sessionId}</span>
              {publicUrl && (
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(publicUrl);
                    setCopiedLink(true);
                    setTimeout(() => setCopiedLink(false), 2000);
                  }}
                  className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-sky-300 hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-sky-400"
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{copiedLink ? "Copied Caller Link" : "Copy Scoped Caller Link"}</span>
                </button>
              )}
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={handleTerminate}
              className="inline-flex items-center gap-1.5 rounded border border-rose-700/70 bg-rose-950/50 px-2.5 py-1 font-semibold text-rose-200 hover:bg-rose-900/60 focus-visible:outline-2 focus-visible:outline-rose-400"
            >
              <Power className="h-3.5 w-3.5" aria-hidden="true" />
              <span>End & Revoke Media</span>
            </button>
          </div>

          {/* Two-panel video area: captions stay BELOW video so hands/face are never obstructed */}
          <div className={`grid gap-4 ${props.compact ? "grid-cols-1" : "lg:grid-cols-2"}`}>
            {/* Caller Video Panel */}
            <div className="rounded-lg border border-slate-800 bg-slate-950 p-3">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-semibold text-white">Caller / Deaf Signer Video</span>
                <div className="flex items-center gap-2">
                  {!cameraReady ? (
                    <button
                      type="button"
                      onClick={enableCamera}
                      className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-1 text-sky-300 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-sky-400"
                    >
                      <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Enable Camera</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={stopCamera}
                      className="rounded border border-slate-700 px-2 py-1 text-slate-300 hover:bg-slate-800"
                    >
                      Stop Camera
                    </button>
                  )}
                </div>
              </div>
              <div className="relative aspect-video w-full overflow-hidden rounded-lg border border-slate-800 bg-[#07090e]">
                <video
                  ref={videoRef}
                  autoPlay
                  muted
                  playsInline
                  aria-label="Live ASL signer preview"
                  className="h-full w-full object-cover"
                />
                {/* Non-obstructive perimeter framing guide for hands + upper body + face */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-3 rounded border-2 border-dashed border-sky-400/40"
                />
                <div className="pointer-events-none absolute bottom-2 left-2 right-2 flex justify-center">
                  <span className="rounded bg-black/75 px-2 py-0.5 text-[11px] text-slate-200">
                    Frame head, shoulders, and signing space above waist
                  </span>
                </div>
              </div>
              <p className="mt-1.5 text-[11px] text-slate-400">{cameraQuality}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleRecognizeSample}
                  className="inline-flex items-center gap-1.5 rounded bg-sky-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-600 focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-50"
                >
                  <Bot className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Recognize ASL → English</span>
                </button>
              </div>
            </div>

            {/* Interpreter / Avatar Video Panel */}
            <div className="rounded-lg border border-slate-800 bg-slate-950 p-3">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-semibold text-white">Interpreter / ASL Avatar Display</span>
                <span className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300">
                  {session.interpreter?.connectionState ?? "NO INTERPRETER ACTIVE"}
                </span>
              </div>

              <div className="flex aspect-video w-full flex-col items-center justify-center rounded-lg border border-slate-800 bg-[#0b101b] p-4 text-center">
                {session.interpreter?.connectionState === "CONNECTED" ? (
                  <div className="space-y-1">
                    <UserCheck className="mx-auto h-8 w-8 text-emerald-400" aria-hidden="true" />
                    <p className="text-sm font-semibold text-emerald-200">
                      {session.interpreter.interpreterDisplayName ?? "Qualified Human Interpreter Connected"}
                    </p>
                    {session.interpreter.isMock && (
                      <span className="inline-block rounded bg-amber-900/70 px-2 py-0.5 text-[11px] text-amber-200">
                        SIMULATED MOCK INTERPRETER (TEST ONLY)
                      </span>
                    )}
                  </div>
                ) : avatarPreviewUrl ? (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-2">
                    <span className="rounded bg-amber-900/70 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                      AI-GENERATED ASL AVATAR (NOT A HUMAN INTERPRETER)
                    </span>
                    <img
                      src={avatarPreviewUrl}
                      alt="Generated ASL avatar signing preview"
                      className="max-h-40 rounded border border-slate-700 object-contain"
                    />
                  </div>
                ) : (
                  <div className="max-w-xs space-y-2 text-xs text-slate-400">
                    <UserCheck className="mx-auto h-7 w-7 text-slate-500" aria-hidden="true" />
                    <p>
                      Human interpreter video or approved non-emergency ASL avatar renders in this dedicated panel
                      without caption overlap.
                    </p>
                    {session.interpreter?.manualHandoffUrl && (
                      <a
                        href={session.interpreter.manualHandoffUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded bg-sky-700 px-3 py-1.5 font-semibold text-white hover:bg-sky-600"
                      >
                        <span>Open Approved Sorenson Handoff</span>
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                )}
              </div>

              {/* Interpreter Controls */}
              <div className="mt-2 space-y-2">
                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300">
                  <input
                    type="checkbox"
                    checked={authorizeSorensonData}
                    onChange={(e) => setAuthorizeSorensonData(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950"
                  />
                  <span>Authorize Sorenson session metadata transmission (never auto-transmitted)</span>
                </label>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleRequestInterpreter("request")}
                    className="inline-flex items-center gap-1.5 rounded bg-violet-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-600 focus-visible:outline-2 focus-visible:outline-violet-400 disabled:opacity-50"
                  >
                    <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Request ASL Interpreter</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleRequestInterpreter("escalate")}
                    className="inline-flex items-center gap-1.5 rounded border border-amber-500/70 bg-amber-950/60 px-3 py-1.5 text-xs font-semibold text-amber-100 hover:bg-amber-900/60 focus-visible:outline-2 focus-visible:outline-amber-400 disabled:opacity-50"
                  >
                    <PhoneForwarded className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Escalate to Human VRI</span>
                  </button>
                  {session.interpreter && session.interpreter.connectionState !== "ENDED" && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleRequestInterpreter("cancel")}
                      className="rounded border border-slate-700 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                    >
                      Cancel VRI Request
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* English-to-ASL Avatar + Speech Output (non-emergency approved only) */}
          <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-white">
                Staff / Assistant Response → ASL Avatar (Non-Emergency Policy Gated)
              </span>
              <select
                aria-label="ASL avatar identity"
                value={avatarIdentity}
                onChange={(e) => setAvatarIdentity(e.target.value as "FEMALE" | "MALE")}
                className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white"
              >
                <option value="FEMALE">Avatar: Female</option>
                <option value="MALE">Avatar: Male</option>
              </select>
            </div>
            <div className="mt-2 flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                aria-label="English response to convert to ASL avatar"
                value={avatarText}
                onChange={(e) => setAvatarText(e.target.value)}
                placeholder="Type English response for non-emergency ASL avatar rendering..."
                className="flex-1 rounded border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white placeholder-slate-500 focus-visible:outline-2 focus-visible:outline-sky-400"
              />
              <button
                type="button"
                disabled={busy || !avatarText.trim()}
                onClick={handleGenerateAvatar}
                className="inline-flex items-center justify-center gap-1.5 rounded bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-600 disabled:opacity-50"
              >
                <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Generate ASL Avatar</span>
              </button>
            </div>
            {(props.surface === "ivorie" || props.surface === "campus" || props.surface === "venue" || props.surface === "transit") && (
              <label className="mt-2 inline-flex items-center gap-1.5 text-[11px] text-slate-300">
                <input
                  type="checkbox"
                  checked={confirmConsequential}
                  onChange={(e) => setConfirmConsequential(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950"
                />
                <span>Participant/operator explicitly confirmed consequential service request details</span>
              </label>
            )}
          </div>

          {/* Captions & Transcript Feed + Accessible Text Fallback */}
          <div className="rounded-lg border border-slate-800 bg-slate-950 p-3">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-300">
                Authorized Captions, Transcript & Accessible Text Fallback
              </h3>
              <span className="text-[11px] text-amber-300">
                AI translations never auto-populate CAD incident facts
              </span>
            </div>
            <div
              role="log"
              aria-live="polite"
              aria-label="ASL session captions and transcript"
              className="max-h-56 space-y-2 overflow-y-auto rounded border border-slate-800 bg-[#080b12] p-2.5 text-xs"
            >
              {segments.length === 0 ? (
                <p className="text-slate-500">No captions or text messages recorded yet.</p>
              ) : (
                segments.map((seg) => (
                  <div key={seg.segmentId} className="rounded border border-slate-800/80 bg-slate-900/70 p-2">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                      <span className="font-semibold text-slate-200">{seg.speakerRole.replace(/_/g, " ")}</span>
                      <span>· {seg.direction.replace(/_/g, " ")}</span>
                      {seg.aiGenerated && (
                        <span className="rounded bg-amber-900/60 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
                          AI-GENERATED
                        </span>
                      )}
                      {seg.synthesizedAudioGenerated && (
                        <span className="rounded bg-purple-900/60 px-1.5 py-0.5 text-[10px] font-semibold text-purple-200">
                          AI-SYNTHESIZED AUDIO
                        </span>
                      )}
                      {seg.confidence !== undefined && (
                        <span>Confidence: {Math.round(seg.confidence * 100)}%</span>
                      )}
                      {seg.lowConfidenceWarning && (
                        <span className="rounded bg-rose-900/70 px-1.5 py-0.5 text-[10px] text-rose-200">
                          LOW CONFIDENCE — VERIFY WITH HUMAN VRI
                        </span>
                      )}
                      {seg.isMock && (
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                          MOCK
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-slate-100">{seg.translatedContent}</p>
                    {seg.originalContent !== seg.translatedContent && (
                      <p className="mt-0.5 text-[11px] text-slate-400">Original: {seg.originalContent}</p>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="mt-2 flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                aria-label="Accessible text communication fallback message"
                value={textDraft}
                onChange={(e) => setTextDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void handleSendText();
                  }
                }}
                placeholder="Send accessible two-way text message (always available, even during provider outages)..."
                className="flex-1 rounded border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white placeholder-slate-500 focus-visible:outline-2 focus-visible:outline-sky-400"
              />
              <button
                type="button"
                disabled={busy || !textDraft.trim()}
                onClick={handleSendText}
                className="inline-flex items-center justify-center gap-1.5 rounded border border-sky-600 bg-sky-950/60 px-3 py-1.5 text-xs font-semibold text-sky-100 hover:bg-sky-900/60 disabled:opacity-50"
              >
                <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Send Text</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {(props.surface === "campus" || props.surface === "k12" || props.surface === "venue" || props.surface === "transit") && (
        <AslAnnouncementsPanel surface={props.surface} />
      )}
    </section>
  );
}
