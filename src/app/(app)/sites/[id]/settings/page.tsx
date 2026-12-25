import { GoogleCard } from "@/features/google";
import { SiteSettings } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";
import { nextOf } from "../next";

export default async function SiteSettingsPage({ params }: { params: Promise<{ id: string }> }) {
  const { user } = await requireMember();
  const { id } = await params;
  return <SiteSettings id={id} task={await nextOf(id)} data={<GoogleCard siteId={id} admin={user.role === "admin"} />} />;
}
