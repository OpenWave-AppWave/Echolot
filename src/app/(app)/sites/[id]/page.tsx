import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { DomainType, estimateFor } from "@/features/answers";
import { wrongStatements } from "@/features/answers/server";
import { AccessStage, ContentStages, judgeAgainAction, OutsideStages } from "@/features/site-audit";
import { SiteResult, StartAudit } from "@/features/score-report";
import { GoogleFigure, MapsFigure } from "@/features/search";
import { openDisagreements, SiteOverview, siteNames } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { Header } from "./header";
import { nextOf } from "./next";
import { SitePage } from "./site-page";

// The title template of the site layout counts for the pages below it, not for this one.
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const [{ id }, t] = await Promise.all([params, getTranslations(), requireMember()]);
  const name = (await withoutQueryValues(siteNames())).find((one) => one.id === id)?.name;
  // No name: there is no such site, and the layout says so in the title.
  return name ? { title: `${t("site.tabs.overview")}, ${name}` } : {};
}

export default async function SiteOverviewPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const [{ id }, search] = await Promise.all([params, searchParams]);
  const task = await nextOf(id);
  const disagreements = await withoutQueryValues(openDisagreements(id));
  return <><Header id={id} title="site.tabs.overview" /><SiteOverview id={id} task={task} estimate={estimateFor} start={<StartAudit siteId={id} estimate={estimateFor({ siteId: id, kind: "point_zero" })} />} result={<SiteResult id={id} search={search} google={<><GoogleFigure siteId={id} /><MapsFigure siteId={id} /></>} />} evidence={<>
    <OutsideStages id={id} search={search} typeControl={(host, type) => <DomainType siteId={id} host={host} type={type} corrected={judgeAgainAction} />} />
    <AccessStage id={id} disagreements={disagreements} search={search} />
    <ContentStages id={id} joined={{ wrongStatements, openDisagreements }} search={search} />
  </>} /><SitePage id={id} search={search} here={`/sites/${id}`} /></>;
}
