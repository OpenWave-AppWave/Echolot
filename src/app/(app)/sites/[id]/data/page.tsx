import { estimateFor } from "@/features/answers";
import { SiteFlow } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";

export default async function SiteFlowPage({ params }: { params: Promise<{ id: string }> }) {
  await requireMember();
  return <SiteFlow id={(await params).id} estimate={estimateFor} />;
}
