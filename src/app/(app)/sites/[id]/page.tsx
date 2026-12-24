import { DomainType } from "@/features/answers";
import { AccessStage, ContentStages, judgeAgainAction, OutsideStages } from "@/features/site-audit";
import { openDisagreements, SiteOverview } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";

export default async function SiteOverviewPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const [{ id }, search] = await Promise.all([params, searchParams]);
  const disagreements = await withoutQueryValues(openDisagreements(id));
  return <SiteOverview id={id} result={<>
    <OutsideStages id={id} search={search} typeControl={(host, type) => <DomainType siteId={id} host={host} type={type} corrected={judgeAgainAction} />} />
    <AccessStage id={id} disagreements={disagreements} search={search} />
    <ContentStages id={id} search={search} />
  </>} />;
}
