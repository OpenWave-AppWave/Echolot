import { SiteSettings } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";
import { Header, titled } from "../header";
import { nextOf } from "../next";

export const generateMetadata = titled("site.tabs.settings");

export default async function SiteSettingsPage({ params }: { params: Promise<{ id: string }> }) {
  await requireMember();
  const { id } = await params;
  return (
    <>
      <Header id={id} title="site.tabs.settings" />
      <SiteSettings id={id} task={await nextOf(id)} />
    </>
  );
}
