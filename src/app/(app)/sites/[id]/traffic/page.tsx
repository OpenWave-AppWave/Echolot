import { notFound } from "next/navigation";
import { z } from "zod";
import { Traffic } from "@/features/google";
import { requireMember } from "@/platform/auth/session";

export default async function SiteTrafficPage({ params }: { params: Promise<{ id: string }> }) {
  await requireMember();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  return <Traffic siteId={id} />;
}
