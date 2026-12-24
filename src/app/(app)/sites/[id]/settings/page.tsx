import { SiteSettings } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";
import { nextOf } from "../next";

export default async function SiteSettingsPage({ params }: { params: Promise<{ id: string }> }) {
  await requireMember();
  const { id } = await params;
  return <SiteSettings id={id} task={await nextOf(id)} />;
}
