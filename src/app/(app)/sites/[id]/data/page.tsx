import { estimateFor } from "@/features/answers";
import { BackgroundStrip, SiteFlow } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";
import { Header, titled } from "../header";

export const generateMetadata = titled("site.tabs.data");

export default async function SiteFlowPage({ params }: { params: Promise<{ id: string }> }) {
  await requireMember();
  const { id } = await params;
  return (
    <>
      <Header id={id} title="site.tabs.data" />
      <SiteFlow id={id} estimate={estimateFor} leadsOn />
      <BackgroundStrip id={id} />
    </>
  );
}
