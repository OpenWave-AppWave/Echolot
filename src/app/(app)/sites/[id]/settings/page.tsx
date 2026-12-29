import { SiteSettings } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";
import { Header, titled } from "../header";
import { nextOf } from "../next";

export const generateMetadata = titled("site.tabs.settings");

export default async function SiteSettingsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const [{ id }, { firm }] = await Promise.all([params, searchParams]);
  return (
    <>
      <Header id={id} title="site.tabs.settings" />
      <SiteSettings id={id} task={await nextOf(id)} firm={typeof firm === "string" ? firm.slice(0, 200) : undefined} />
    </>
  );
}
