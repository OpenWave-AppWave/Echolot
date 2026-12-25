import { notFound } from "next/navigation";
import { z } from "zod";
import { POSITION_FIGURES, Positions } from "@/features/search";
import { requireMember } from "@/platform/auth/session";
import { PURPOSES } from "@/platform/db/schema";
import { SitePage } from "../site-page";

const ASKED = z.object({
  figure: z.enum(POSITION_FIGURES).optional().catch(undefined),
  choose: z.enum(["1", "partial"]).optional().catch(undefined),
  phrase: z.uuid().optional().catch(undefined),
  purpose: z.enum(PURPOSES).optional().catch(undefined),
  service: z.string().optional().catch(undefined),
  topic: z.literal("none").optional().catch(undefined),
});

export default async function SiteGooglePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const [{ id }, search] = await Promise.all([params, searchParams]);
  if (!z.uuid().safeParse(id).success) notFound();
  return (
    <>
      <Positions siteId={id} {...ASKED.parse(search)} />
      <SitePage id={id} search={search} here={`/sites/${id}/google`} />
    </>
  );
}
