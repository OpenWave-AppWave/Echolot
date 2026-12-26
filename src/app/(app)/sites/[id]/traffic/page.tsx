import { notFound } from "next/navigation";
import { z } from "zod";
import { BING_FIGURES, BingTraffic, Copilot, COPILOT_FIGURES } from "@/features/bing";
import { BOT_FIGURES, BotTraffic } from "@/features/bot-logs";
import { Traffic, TRAFFIC_FIGURES } from "@/features/google";
import { requireMember } from "@/platform/auth/session";
import { Header, titled } from "../header";

const ASKED = z.object({ figure: z.enum(TRAFFIC_FIGURES).optional().catch(undefined), bing: z.enum(BING_FIGURES).optional().catch(undefined), bots: z.enum(BOT_FIGURES).optional().catch(undefined), copilot: z.enum(COPILOT_FIGURES).optional().catch(undefined), to: z.iso.date().optional().catch(undefined) });

export const generateMetadata = titled("site.tabs.traffic");

export default async function SiteTrafficPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const search = await searchParams;
  const { bing, bots, copilot, ...google } = ASKED.parse({ ...search, bing: search.figure, bots: search.figure, copilot: search.figure });
  return (
    <>
      <Header id={id} title="site.tabs.traffic" />
      <div className="grid grid-cols-1 min-w-0 gap-10">
        <Traffic siteId={id} {...google} />
        <BingTraffic siteId={id} figure={bing} />
        <Copilot siteId={id} figure={copilot} />
        <BotTraffic siteId={id} figure={bots} />
      </div>
    </>
  );
}
