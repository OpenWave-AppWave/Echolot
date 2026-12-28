import { notFound } from "next/navigation";
import { z } from "zod";
import { Listing, LISTING_FIGURES } from "@/features/listing";
import { listingNow } from "@/features/site-audit";
import { siteServesPlace } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { Header, titled } from "../header";

const ASKED = z.object({
  figure: z.enum(LISTING_FIGURES).optional().catch(undefined),
  review: z.string().max(500).optional().catch(undefined),
  rows: z.coerce.number().int().min(1).max(1000).optional().catch(undefined),
});

export const generateMetadata = titled("site.tabs.listing");

export default async function SiteListingPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const [{ id }, search] = await Promise.all([params, searchParams]);
  if (!z.uuid().safeParse(id).success || !(await siteServesPlace(id))) notFound();
  return (
    <>
      <Header id={id} title="site.tabs.listing" />
      <Listing siteId={id} audit={await withoutQueryValues(listingNow(id))} {...ASKED.parse(search)} />
    </>
  );
}
