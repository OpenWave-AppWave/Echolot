import { SiteOverview } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";

export default async function SiteOverviewPage({ params }: { params: Promise<{ id: string }> }) {
  await requireMember();
  return <SiteOverview id={(await params).id} />;
}
