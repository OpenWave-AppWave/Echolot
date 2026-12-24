import { AccessStage } from "@/features/site-audit";
import { SiteOverview } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";

export default async function SiteOverviewPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const [{ id }, search] = await Promise.all([params, searchParams]);
  return <SiteOverview id={id} result={<AccessStage id={id} search={search} />} />;
}
