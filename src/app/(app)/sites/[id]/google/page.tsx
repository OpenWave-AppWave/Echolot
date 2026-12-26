import { notFound } from "next/navigation";
import { z } from "zod";
import { Maps, MAPS_FIGURES, POSITION_FIGURES, Positions } from "@/features/search";
import { requireMember } from "@/platform/auth/session";
import { PURPOSES } from "@/platform/db/schema";
import { Header, titled } from "../header";
import { SitePage } from "../site-page";

const ASKED = z.object({
  figure: z.enum(POSITION_FIGURES).optional().catch(undefined),
  mapsFigure: z.enum(MAPS_FIGURES).optional().catch(undefined),
  maps: z.uuid().optional().catch(undefined),
  choose: z.enum(["1", "partial"]).optional().catch(undefined),
  phrase: z.uuid().optional().catch(undefined),
  purpose: z.enum(PURPOSES).optional().catch(undefined),
  service: z.string().optional().catch(undefined),
  topic: z.literal("none").optional().catch(undefined),
});

export const generateMetadata = titled("site.tabs.google");

export default async function SiteGooglePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const [{ id }, search] = await Promise.all([params, searchParams]);
  if (!z.uuid().safeParse(id).success) notFound();
  const { maps, mapsFigure, ...asked } = ASKED.parse({ ...search, mapsFigure: search.figure });
  return (
    <>
      <Header id={id} title="site.tabs.google" />
      <div className="grid grid-cols-1 min-w-0 gap-10">
        <Positions siteId={id} {...asked} />
        {!asked.choose && <Maps siteId={id} figure={mapsFigure} phrase={maps} />}
      </div>
      <SitePage id={id} search={search} here={`/sites/${id}/google`} />
    </>
  );
}
