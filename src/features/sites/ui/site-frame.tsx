import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { PageHeader } from "@/components/page-header";
import { SectionTabs } from "@/components/section-tabs";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { lastEventId } from "@/platform/runs/flow-data";
import { Live } from "./live";
import { sitePage } from "./site-parts";
import { SiteStatus } from "./site-status";

/** Around every page of a site: its name, its sentence, its sections, and the stream that keeps them true. */
export async function SiteFrame({ id, children }: { id: string; children: ReactNode }) {
  await requireMember();
  // Before the flow: an event stored in between is told again rather than missed.
  const after = await withoutQueryValues(lastEventId());
  const [{ site }, t] = await Promise.all([sitePage(id), getTranslations("site")]);
  return (
    <div className="grid min-w-0 gap-6">
      <Live siteId={site.id} after={after} />
      <PageHeader title={<span className="[overflow-wrap:anywhere]">{site.host + site.basePath}</span>} description={site.brand} />
      <SiteStatus id={site.id} />
      <SectionTabs label={t("tabs.label")} tabs={[{ href: `/sites/${site.id}`, label: t("tabs.overview") }, { href: `/sites/${site.id}/data`, label: t("tabs.data") }, { href: `/sites/${site.id}/settings`, label: t("tabs.settings") }]} />
      {children}
    </div>
  );
}

export const siteName = async (id: string) => sitePage(id).then(({ site }) => site.host + site.basePath);
