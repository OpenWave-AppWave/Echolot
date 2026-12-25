import { notFound } from "next/navigation";
import { z } from "zod";
import { Traffic, TRAFFIC_FIGURES } from "@/features/google";
import { requireMember } from "@/platform/auth/session";

const ASKED = z.object({ figure: z.enum(TRAFFIC_FIGURES).optional().catch(undefined), to: z.iso.date().optional().catch(undefined) });

export default async function SiteTrafficPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  return <Traffic siteId={id} {...ASKED.parse(await searchParams)} />;
}
