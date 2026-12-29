import { notFound } from "next/navigation";
import { z } from "zod";
import { LINK_FIGURES, Links, placesView } from "@/features/links";
import { GoogleTabs } from "@/features/search";
import { linksNow } from "@/features/site-audit/server";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { Header, titled } from "../../header";

const ASKED = z.object({
  figure: z.enum(LINK_FIGURES).optional().catch(undefined),
  place: z.uuid().optional().catch(undefined),
  rows: z.coerce.number().int().min(1).max(100).optional().catch(undefined),
});

export const generateMetadata = titled("positions.tab.links");

export default async function LinksPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const [{ id }, search] = await Promise.all([params, searchParams]);
  if (!z.uuid().safeParse(id).success) notFound();
  const [view, counts] = await withoutQueryValues(Promise.all([placesView(id), linksNow(id)]));
  if (!view) notFound();
  return (
    <>
      <Header id={id} title="site.tabs.google" />
      <div className="grid min-w-0 grid-cols-1 gap-8">
        <GoogleTabs siteId={id} current="links" />
        <Links siteId={id} view={view} counts={counts} {...ASKED.parse(search)} />
      </div>
    </>
  );
}
