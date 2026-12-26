import { BingCard, Submissions } from "@/features/bing";
import { GoogleCard, OwnerLink, PanelSettings } from "@/features/google";
import { ReadingsPanel } from "@/features/search";
import { SiteSettings } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";
import { Header, titled } from "../header";
import { nextOf } from "../next";

export const generateMetadata = titled("site.tabs.settings");

export default async function SiteSettingsPage({ params }: { params: Promise<{ id: string }> }) {
  const { user } = await requireMember();
  const { id } = await params;
  const data = (
    <>
      <ReadingsPanel siteId={id} admin={user.role === "admin"} />
      <GoogleCard siteId={id} admin={user.role === "admin"} />
      <BingCard siteId={id} admin={user.role === "admin"} />
      <Submissions siteId={id} admin={user.role === "admin"} />
      <OwnerLink siteId={id} admin={user.role === "admin"} />
      <PanelSettings siteId={id} />
    </>
  );
  return (
    <>
      <Header id={id} title="site.tabs.settings" />
      <SiteSettings id={id} task={await nextOf(id)} data={data} />
    </>
  );
}
