"use client";

import { useCallback, useEffect, useState } from "react";
import { Hand, Lock, MessageSquareText, PhoneForwarded } from "lucide-react";
import { isAslTranslationUiEnabled } from "@/lib/runtime-flags";
import { aslClientApi } from "./AslClientApi";

export function AslCallerPortal({ token }: { token: string }) {
  const uiEnabled = isAslTranslationUiEnabled();
  const [view, setView] = useState<Awaited<ReturnType<typeof aslClientApi.getPublicCallerSession>>["session"] | null>(null);
  const [textMsg, setTextMsg] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await aslClientApi.getPublicCallerSession(token);
      setView(res.session);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, [token]);

  useEffect(() => {
    if (!uiEnabled) return;
    void load();
    const timer = window.setInterval(() => void load(), 6000);
    return () => window.clearInterval(timer);
  }, [load, uiEnabled]);

  if (!uiEnabled) {
    return (
      <main className="mx-auto max-w-2xl p-6 text-slate-200">
        <p className="text-sm">NexCort iQ Translate — ASL is disabled in this environment.</p>
      </main>
    );
  }

  async function submitConsent(granted: boolean) {
    setBusy(true);
    try {
      const res = await aslClientApi.postPublicCallerAction(token, {
        action: "consent",
        consent: {
          granted,
          subjectType: view?.surface === "k12" ? "minor_with_guardian" : "adult",
          consentMethod: granted ? "caller_web" : "declined",
          disclosedAiGeneratedNotice: true,
          disclosedNoModelTraining: true,
        },
      });
      setView(res.session);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function sendText() {
    if (!textMsg.trim()) return;
    setBusy(true);
    try {
      const res = await aslClientApi.postPublicCallerAction(token, {
        action: "text_message",
        text: textMsg.trim(),
      });
      setView(res.session);
      setTextMsg("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function requestHuman() {
    setBusy(true);
    try {
      const res = await aslClientApi.postPublicCallerAction(token, {
        action: "request_interpreter",
        urgency: view?.emergencyClassification === "non_emergency" ? "urgent" : "emergency",
      });
      setView(res.session);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-3xl space-y-4 p-4 text-slate-100">
      <header className="rounded-xl border border-slate-800 bg-[#0f1117] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Hand className="h-5 w-5 text-sky-400" aria-hidden="true" />
            <h1 className="text-lg font-semibold text-white">NexCort iQ Translate — ASL Caller Access</h1>
          </div>
          <span className="inline-flex items-center gap-1 rounded border border-emerald-700/60 bg-emerald-950/40 px-2 py-0.5 text-[11px] text-emerald-200">
            <Lock className="h-3 w-3" aria-hidden="true" />
            <span>Single-Session Scoped Link</span>
          </span>
        </div>
        <p className="mt-1 text-xs text-slate-400">
          Intelligence at the Speed of Response · Accessible communication with qualified human interpreter escalation
        </p>
      </header>

      {error && (
        <div role="alert" className="rounded-lg border border-rose-700 bg-rose-950/40 p-3 text-xs text-rose-100">
          {error}
        </div>
      )}

      {view && (
        <div className="space-y-4">
          {view.consentRequired && !view.consentGranted && (
            <div className="rounded-lg border border-amber-500/70 bg-amber-950/40 p-4 text-xs text-amber-100">
              <p className="font-semibold">Consent &amp; Privacy Notice</p>
              <p className="mt-1">
                Your session is scoped strictly to this agency contact. AI translations (when enabled) are clearly
                marked and your video is NEVER used to train external AI models.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => submitConsent(true)}
                  className="rounded bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500 focus-visible:outline-2 focus-visible:outline-emerald-300"
                >
                  I Consent to Proceed
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => submitConsent(false)}
                  className="rounded border border-slate-600 px-3 py-1.5 text-slate-200 hover:bg-slate-800"
                >
                  Text Communication Only
                </button>
              </div>
            </div>
          )}

          <div className="space-y-3 rounded-xl border border-slate-800 bg-[#0f1117] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs" role="status" aria-live="polite">
              <span>Status: <strong className="text-sky-300">{view.state}</strong></span>
              <span>Interpreter: <strong className="text-violet-300">{view.interpreterState}</strong></span>
            </div>

            {view.humanEscalationAvailable && (
              <button
                type="button"
                disabled={busy}
                onClick={requestHuman}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-violet-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-violet-600 focus-visible:outline-2 focus-visible:outline-violet-400"
              >
                <PhoneForwarded className="h-4 w-4" aria-hidden="true" />
                <span>Request Qualified Human ASL Interpreter</span>
              </button>
            )}

            {view.interpreterManualHandoffUrl && (
              <a
                href={view.interpreterManualHandoffUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="block rounded-lg border border-sky-600 bg-sky-950/50 p-3 text-center text-xs font-semibold text-sky-100 hover:bg-sky-900/60"
              >
                Open Approved Sorenson VRI Interpreter Link
              </a>
            )}

            <div
              role="log"
              aria-live="polite"
              aria-label="Accessible conversation log"
              className="max-h-60 space-y-2 overflow-y-auto rounded border border-slate-800 bg-[#080b12] p-3 text-xs"
            >
              {view.segments.length === 0 ? (
                <p className="text-slate-500">Type below or await agency responder update.</p>
              ) : (
                view.segments.map((s) => (
                  <div key={s.segmentId} className="rounded bg-slate-900/70 p-2">
                    <span className="font-semibold text-sky-300">{s.speakerRole}: </span>
                    <span>{s.translatedContent}</span>
                    {s.aiGenerated && (
                      <span className="ml-2 rounded bg-amber-900/60 px-1 text-[10px] text-amber-200">
                        AI-GENERATED
                      </span>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                aria-label="Send accessible text message"
                value={textMsg}
                onChange={(e) => setTextMsg(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void sendText();
                  }
                }}
                placeholder="Type accessible message to responder..."
                className="flex-1 rounded border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white focus-visible:outline-2 focus-visible:outline-sky-400"
              />
              <button
                type="button"
                disabled={busy || !textMsg.trim()}
                onClick={sendText}
                className="inline-flex items-center gap-1.5 rounded bg-sky-600 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
              >
                <MessageSquareText className="h-4 w-4" aria-hidden="true" />
                <span>Send</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
