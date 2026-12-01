"use client";

import { useSession } from "@/components/auth/session-context";
import { AslSessionWorkspace } from "@/components/asl/AslSessionWorkspace";
import { isAslTranslationUiEnabled } from "@/lib/runtime-flags";

export default function PsapAslStudioPage() {
  const { isLoading } = useSession();
  if (!isAslTranslationUiEnabled()) {
    return (
      <div className="p-6 text-sm text-slate-400">
        NexCort iQ Translate — ASL is disabled in this environment.
      </div>
    );
  }
  if (isLoading) return null;
  return (
    <div className="p-4 md:p-6">
      <AslSessionWorkspace
        surface="psap_cad"
        defaultClassification="emergency"
        heading="NexCort iQ Translate — ASL (PSAP & CAD Accessibility)"
      />
    </div>
  );
}
