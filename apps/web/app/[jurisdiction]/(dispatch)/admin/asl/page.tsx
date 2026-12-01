"use client";

import { useSession } from "@/components/auth/session-context";
import { AslAdminConsole } from "@/components/asl/AslAdminConsole";
import { isAslTranslationUiEnabled } from "@/lib/runtime-flags";

const ASL_ADMIN_ROLES = new Set(["agencyadmin", "agencyit", "rcsuperadmin"]);

export default function AgencyAdminAslPage() {
  const { user, isLoading } = useSession();
  if (!isAslTranslationUiEnabled()) {
    return (
      <div className="p-6 text-sm text-slate-400">
        NexCort iQ Translate — ASL is disabled in this environment.
      </div>
    );
  }
  if (isLoading) return null;
  if (!user || !ASL_ADMIN_ROLES.has(String(user.role))) {
    return (
      <div className="p-6">
        <h1 className="text-lg font-semibold text-white">ASL Governance</h1>
        <p className="mt-2 text-sm text-slate-400">
          Only agency administrators and agency IT can manage tenant ASL policies and vendor credentials.
        </p>
      </div>
    );
  }
  return (
    <div className="p-4 md:p-6">
      <AslAdminConsole defaultAgencyId={user.agencyId} />
    </div>
  );
}
