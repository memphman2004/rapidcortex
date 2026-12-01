import { notFound } from "next/navigation";
import { AslAdminConsole } from "@/components/asl/AslAdminConsole";
import { requireRole } from "@/lib/auth/require-role";
import { isAslTranslationUiEnabled } from "@/lib/runtime-flags";

export const metadata = {
  title: "ASL Governance & Providers | NexCort iQ",
  robots: { index: false, follow: false },
};

export default async function RcAdminAslPage() {
  if (!isAslTranslationUiEnabled()) notFound();
  await requireRole(["rcsuperadmin", "rcadmin", "rcitadmin"]);
  return (
    <div className="p-4 md:p-6">
      <AslAdminConsole />
    </div>
  );
}
