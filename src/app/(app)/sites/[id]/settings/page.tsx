import { SiteSettings } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";

export default async function SiteSettingsPage({ params }: { params: Promise<{ id: string }> }) {
  await requireMember();
  return <SiteSettings id={(await params).id} />;
}
