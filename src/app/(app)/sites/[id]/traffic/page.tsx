import { notFound, unstable_rethrow } from "next/navigation";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { z } from "zod";
import { ErrorState } from "@/components/error-state";
import { SectionTabs } from "@/components/section-tabs";
import { BING_FIGURES, BingTraffic, Copilot, COPILOT_FIGURES } from "@/features/bing";
import { BOT_FIGURES, BotTraffic, logsAtOnce } from "@/features/bot-logs";
import { AnalyticsPart, EnquiriesPart, GooglePart, partOfFigure, TRAFFIC_FIGURES, TrafficFirstView, trafficPicture, TrafficSheet } from "@/features/google";
import { GuideHint, type GuideKey } from "@/features/guides";
import { requireMember } from "@/platform/auth/session";
import { type Source, sourcesOf } from "../connect/sources";
import { factsOfSite, LogHints, SiteGuide } from "../guide";
import { Header, titled } from "../header";

const PARTS = ["google", "analytics", "bing", "bots", "enquiries"] as const;
type Part = (typeof PARTS)[number];
const SOURCE = { google: "gsc", analytics: "ga4", bing: "bing", bots: "logs" } as const;
const ASKED = z.object({ part: z.enum(PARTS).optional().catch(undefined), figure: z.enum(TRAFFIC_FIGURES).optional().catch(undefined), bing: z.enum(BING_FIGURES).optional().catch(undefined), bots: z.enum(BOT_FIGURES).optional().catch(undefined), copilot: z.enum(COPILOT_FIGURES).optional().catch(undefined), to: z.iso.date().optional().catch(undefined) });

/** The part that stands open unless one is asked for: of the first source that is connected, or was given as files, else of the first that needs a person. */
function firstPart(sources: Source[]): Part {
  const of = (fits: (source: Source) => boolean) => (Object.keys(SOURCE) as (keyof typeof SOURCE)[]).find((part) => sources.some((source) => source.kind === SOURCE[part] && fits(source)));
  return of(({ state, said }) => state === "on" || said === "given") ?? of(({ state }) => state === "broken") ?? "google";
}

/** One part of the page. One that cannot be read says so in its place, and the others stay. */
async function drawn(part: Part, draw: () => Promise<ReactNode>) {
  try {
    return await draw();
  } catch (error) {
    unstable_rethrow(error);
    console.error(`part ${part} of the traffic page not read (${error instanceof Error ? error.name : "unknown"})`);
    return <ErrorState />;
  }
}

export const generateMetadata = titled("site.tabs.traffic");

export default async function SiteTrafficPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user } = await requireMember();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const search = await searchParams;
  const { part: asked, figure, to, bing, bots, copilot } = ASKED.parse({ ...search, bing: search.figure, bots: search.figure, copilot: search.figure });
  const facts = await factsOfSite(id);
  if (!facts) notFound();
  const [t, sources, logs, picture] = await Promise.all([getTranslations("traffic"), sourcesOf(id), logsAtOnce(id), trafficPicture(id)]);
  // A figure opens the part it belongs to.
  const part = figure ? partOfFigure(figure) : bing || copilot ? "bing" : bots ? "bots" : (asked ?? firstPart(sources));
  const root = `/sites/${id}/traffic`;
  const href = (guide: GuideKey) => `?${new URLSearchParams({ part, guide })}`;
  const hint = (guide: GuideKey) => <GuideHint guide={guide} href={href(guide)} withCost={false} />;
  const draw: Record<Part, () => Promise<ReactNode>> = {
    google: () => GooglePart({ siteId: id, help: hint("search_console") }),
    analytics: () => AnalyticsPart({ siteId: id, help: hint("analytics") }),
    bing: async () => <>{await BingTraffic({ siteId: id, figure: bing, help: hint("bing") })}{await Copilot({ siteId: id, figure: copilot })}</>,
    bots: () => BotTraffic({ siteId: id, figure: bots, isDrawn: !picture, help: <LogHints facts={facts} admin={user.role === "admin"} href={href} /> }),
    enquiries: () => EnquiriesPart({ siteId: id }),
  };
  return (
    <>
      <Header id={id} title="site.tabs.traffic" />
      <div className="grid grid-cols-1 min-w-0 gap-10" data-testid="traffic">
        <TrafficFirstView siteId={id} logs={logs} />
        <div className="grid grid-cols-1 min-w-0 gap-6">
          <SectionTabs label={t("parts")} tabs={PARTS.map((one) => ({ href: `${root}?part=${one}`, label: t(`part.${one}`) }))} current={`${root}?part=${part}`} />
          <div className="grid grid-cols-1 min-w-0 gap-10">{await drawn(part, draw[part])}</div>
        </div>
      </div>
      {figure && <TrafficSheet siteId={id} metric={figure} to={to} />}
      <SiteGuide id={id} search={search} here={root} />
    </>
  );
}
