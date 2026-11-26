"use client";

import { useQuery } from "@tanstack/react-query";
import { useSession } from "@/components/auth/session-context";
import { useJurisdictionLink } from "@/lib/jurisdiction-context";
import { fetchAgency } from "@/lib/api";
import { deriveVerticalFromAgencyId, normalizeVertical } from "@/lib/vertical";
import { AgencyFeaturesClient } from "@/app/rc-admin/agencies/[agencyId]/features/agency-features-client";

/** Same toggle surface RC uses, pinned to the caller's own agency (session agencyId). */
const ADDON_MANAGER_ROLES: ReadonlySet<string> = new Set(["agencyadmin", "agencyit"]);

export default function AdminAddOnsPage() {
  const { user, isLoading } = useSession();
  const to = useJurisdictionLink();
  const tenantId = user?.agencyId?.trim() ?? "";
  const allowed = Boolean(user && ADDON_MANAGER_ROLES.has(user.role) && tenantId);

  const { data: agency } = useQuery({
    queryKey: ["agency", tenantId],
    queryFn: () => fetchAgency(tenantId),
    enabled: allowed,
    retry: false,
  });

  if (isLoading) return null;

  if (!user || !ADDON_MANAGER_ROLES.has(user.role)) {
    return (
      <div className="p-4 md:p-6">
        <h1 className="text-lg font-semibold text-white">Feature add-ons</h1>
        <p className="mt-2 max-w-2xl text-sm text-slate-400">
          Only agency administrators and agency IT can manage feature add-ons.
        </p>
      </div>
    );
  }

  if (!tenantId) {
    return (
      <div className="p-4 md:p-6">
        <h1 className="text-lg font-semibold text-white">Feature add-ons</h1>
        <p className="mt-2 max-w-2xl text-sm text-slate-400">
          Your account is not linked to an agency, so feature add-ons are unavailable.
        </p>
      </div>
    );
  }

  const rawVertical = (agency as { vertical?: string } | undefined)?.vertical;
  const vertical = rawVertical ? normalizeVertical(rawVertical) : deriveVerticalFromAgencyId(tenantId);
  const withFlags = agency as
    | { featureFlags?: Record<string, boolean>; entitlements?: { featureFlags?: Record<string, boolean> } }
    | undefined;
  const featureFlags = withFlags?.entitlements?.featureFlags ?? withFlags?.featureFlags ?? {};

  return (
    <div className="p-4 md:p-6">
      <h1 className="text-lg font-semibold text-white">Feature add-ons</h1>
      <p className="mt-1 max-w-2xl text-sm text-slate-400">
        Turn products on and off for your agency. Changes save immediately and are logged.
        Products included in your plan are already on. A monthly product that is on, and not
        already in the plan, is added to the automatic monthly invoice.
      </p>
      <div className="mt-6">
        <AgencyFeaturesClient
          tenantId={tenantId}
          agencyName={agency?.name ?? tenantId}
          canEdit
          vertical={vertical}
          backLink={null}
          invoicesHref={to("/admin/billing/automated-invoices")}
          featureFlags={featureFlags}
        />
      </div>
    </div>
  );
}
