"use client";

import { useCallback, useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import type { AslAnnouncement } from "rapid-cortex-shared";
import { aslClientApi } from "./AslClientApi";

export function AslAnnouncementsPanel({
  surface,
}: {
  surface: "campus" | "k12" | "venue" | "transit";
}) {
  const [items, setItems] = useState<AslAnnouncement[]>([]);
  const [title, setTitle] = useState("");
  const [englishText, setEnglishText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await aslClientApi.listAnnouncements();
      setItems(res.announcements.filter((a) => a.surface === surface));
    } catch {
      /* fail soft */
    }
  }, [surface]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleSubmit() {
    if (!title.trim() || !englishText.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await aslClientApi.createAnnouncement({
        surface,
        title: title.trim(),
        englishText: englishText.trim(),
      });
      setItems((prev) => [res.announcement, ...prev]);
      setTitle("");
      setEnglishText("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleApprove(announcementId: string, approved: boolean) {
    setBusy(true);
    setError(null);
    try {
      const res = await aslClientApi.approveAnnouncement(announcementId, {
        approved,
        generateAvatar: approved,
      });
      setItems((prev) => prev.map((a) => (a.announcementId === announcementId ? res.announcement : a)));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs">
      <div className="flex items-center gap-2 font-semibold text-white">
        <ShieldCheck className="h-4 w-4 text-teal-400" aria-hidden="true" />
        <span>Validated ASL Announcements ({surface.toUpperCase()})</span>
      </div>
      <p className="mt-0.5 text-slate-400">
        ASL public/facility announcements require validation &amp; supervisor/admin approval before distribution.
      </p>

      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        <input
          type="text"
          aria-label="Announcement title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Announcement title"
          className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white placeholder-slate-500"
        />
        <input
          type="text"
          aria-label="Announcement English script"
          value={englishText}
          onChange={(e) => setEnglishText(e.target.value)}
          placeholder="Exact English script to validate"
          className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-white placeholder-slate-500 sm:col-span-2"
        />
      </div>
      <div className="mt-2 flex items-center justify-between gap-2">
        <button
          type="button"
          disabled={busy || !title.trim() || !englishText.trim()}
          onClick={handleSubmit}
          className="rounded bg-slate-800 px-3 py-1.5 font-semibold text-sky-200 hover:bg-slate-700 disabled:opacity-50"
        >
          Submit for Validation
        </button>
        {error && <span className="text-rose-300">{error}</span>}
      </div>

      {items.length > 0 && (
        <ul className="mt-3 space-y-2">
          {items.map((a) => (
            <li key={a.announcementId} className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-800 bg-slate-900/60 px-3 py-2">
              <div>
                <span className="font-semibold text-slate-100">{a.title}</span>
                <span className="ml-2 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                  {a.validationStatus}
                </span>
                <p className="mt-0.5 text-slate-400">{a.englishText}</p>
              </div>
              {a.validationStatus === "PENDING_APPROVAL" && (
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleApprove(a.announcementId, true)}
                    className="rounded bg-emerald-700 px-2.5 py-1 font-semibold text-white hover:bg-emerald-600"
                  >
                    Approve &amp; Publish
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleApprove(a.announcementId, false)}
                    className="rounded border border-rose-700 px-2.5 py-1 text-rose-200 hover:bg-rose-950"
                  >
                    Reject
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
