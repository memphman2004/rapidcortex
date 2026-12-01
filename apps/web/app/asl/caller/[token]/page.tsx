import { notFound } from "next/navigation";
import { AslCallerPortal } from "@/components/asl/AslCallerPortal";
import { isAslTranslationUiEnabled } from "@/lib/runtime-flags";

export const metadata = {
  title: "NexCort iQ Translate — ASL Caller Access",
  robots: { index: false, follow: false },
};

export default async function PublicAslCallerPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  if (!isAslTranslationUiEnabled()) notFound();
  const { token } = await params;
  return (
    <div className="min-h-screen bg-[#07090e] py-6">
      <AslCallerPortal token={decodeURIComponent(token)} />
    </div>
  );
}
