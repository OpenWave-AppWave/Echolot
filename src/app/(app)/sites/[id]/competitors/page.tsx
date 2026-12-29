import { notFound } from "next/navigation";
import { z } from "zod";
import { COMPETITOR_FIGURES, Competitors, FirmSheet } from "@/features/competitors";
import { sheetOf } from "@/features/competitors/server";
import { ComparisonYes } from "@/features/cycles";
import { adsIn } from "@/features/site-audit/server";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { Header, titled } from "../header";
import { refuseAction, swapAction } from "./actions";
import { loadCompetitors } from "./load";

const ASKED = z.object({
  figure: z.enum(COMPETITOR_FIGURES).optional().catch(undefined),
  firm: z.uuid().optional().catch(undefined),
  rows: z.coerce.number().int().min(1).max(1000).optional().catch(undefined),
});

export const generateMetadata = titled("site.tabs.competitors");

export default async function CompetitorsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const [{ id }, search] = await Promise.all([params, searchParams]);
  if (!z.uuid().safeParse(id).success) notFound();
  const { firm, ...asked } = ASKED.parse(search);
  const [view, sheet] = await withoutQueryValues(Promise.all([loadCompetitors(id), firm ? sheetOf(id, firm, adsIn) : null]));
  if (!view) notFound();
  return (
    <>
      <Header id={id} title="site.tabs.competitors" />
      <Competitors siteId={id} view={view} {...asked} yes={<ComparisonYes siteId={id} />} swap={swapAction} refuse={refuseAction}>
        {sheet ? <FirmSheet siteId={id} zone={view.zone} sheet={sheet} /> : undefined}
      </Competitors>
    </>
  );
}
