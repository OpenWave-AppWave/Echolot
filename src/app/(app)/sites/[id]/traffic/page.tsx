import { notFound } from "next/navigation";
import { z } from "zod";
import { BING_FIGURES, BingTraffic, Copilot, COPILOT_FIGURES } from "@/features/bing";
import { BOT_FIGURES, BotTraffic } from "@/features/bot-logs";
import { Traffic, TRAFFIC_FIGURES } from "@/features/google";
import { GuideHint, type GuideKey } from "@/features/guides";
import { requireMember } from "@/platform/auth/session";
import { factsOfSite, GuideLink, LogHints, SiteGuide } from "../guide";
import { Header, titled } from "../header";

const ASKED = z.object({ figure: z.enum(TRAFFIC_FIGURES).optional().catch(undefined), bing: z.enum(BING_FIGURES).optional().catch(undefined), bots: z.enum(BOT_FIGURES).optional().catch(undefined), copilot: z.enum(COPILOT_FIGURES).optional().catch(undefined), to: z.iso.date().optional().catch(undefined) });

export const generateMetadata = titled("site.tabs.traffic");

export default async function SiteTrafficPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user } = await requireMember();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const search = await searchParams;
  const { bing, bots, copilot, ...google } = ASKED.parse({ ...search, bing: search.figure, bots: search.figure, copilot: search.figure });
  const facts = await factsOfSite(id);
  if (!facts) notFound();
  const href = (guide: GuideKey) => `?guide=${guide}`;
  const hint = (guide: GuideKey) => <GuideHint guide={guide} href={href(guide)} withCost={false} />;
  return (
    <>
      <Header id={id} title="site.tabs.traffic" />
      <div className="grid grid-cols-1 min-w-0 gap-10">
        <Traffic siteId={id} {...google} help={{ gsc: hint("search_console"), ga4: hint("analytics"), unused: (["search_console", "analytics"] as const).map((guide) => <GuideLink key={guide} guide={guide} href={href(guide)} />) }} />
        <BingTraffic siteId={id} figure={bing} help={hint("bing")} />
        <Copilot siteId={id} figure={copilot} />
        <BotTraffic siteId={id} figure={bots} help={<LogHints facts={facts} admin={user.role === "admin"} href={href} />} />
      </div>
      <SiteGuide id={id} search={search} here={`/sites/${id}/traffic`} />
    </>
  );
}
