import { notFound } from "next/navigation";
import { z } from "zod";
import { POSITION_FIGURES, Positions } from "@/features/search";
import { requireMember } from "@/platform/auth/session";

const ASKED = z.object({ figure: z.enum(POSITION_FIGURES).optional().catch(undefined), choose: z.enum(["1", "partial"]).optional().catch(undefined) });

export default async function SiteGooglePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  return <Positions siteId={id} {...ASKED.parse(await searchParams)} />;
}
