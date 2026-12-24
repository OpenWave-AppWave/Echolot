import { getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import { requireMember } from "@/platform/auth/session";
import { Live } from "./live";
import { sitePage } from "./site-parts";
import { SiteStatus } from "./site-status";
import { SiteTabs } from "./site-tabs";

/** Around every page of a site: its name, its sentence, its sections, and the stream that keeps them true. */
export async function SiteFrame({ id, children }: { id: string; children: ReactNode }) {
  await requireMember();
  const [{ site, after }, t] = await Promise.all([sitePage(id), getTranslations("site")]);
  return (
    // Once the page lost its connection, nobody knows whether work goes on: the marks stand still.
    <div className="grid min-w-0 gap-6 [&:has([data-disconnected])_.animate-live]:animate-none">
      {/* On paper the report has its own title. */}
      <div className="contents print:hidden">
        <PageHeader title={<span className="[overflow-wrap:anywhere]">{site.host + site.basePath}</span>} description={site.brand} actions={<Link href={`/sites/${site.id}/settings`} className={buttonVariants({ variant: "secondary" })}>{t("tabs.settings")}</Link>} />
        <Live siteId={site.id} timeZone={site.timeZone} after={after} />
        <SiteStatus id={site.id} />
        <SiteTabs label={t("tabs.label")} tabs={[{ href: `/sites/${site.id}`, label: t("tabs.overview") }, { href: `/sites/${site.id}/questions`, label: t("tabs.questions") }, { href: `/sites/${site.id}/answers`, label: t("tabs.answers") }, { href: `/sites/${site.id}/ai`, label: t("tabs.ai") }, { href: `/sites/${site.id}/data`, label: t("tabs.data") }]} />
      </div>
      {children}
    </div>
  );
}

export const siteName = async (id: string) => sitePage(id).then(({ site }) => site.host + site.basePath);
