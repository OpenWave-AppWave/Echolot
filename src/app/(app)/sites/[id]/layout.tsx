import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { LookOnOpen } from "@/features/site-audit";
import { SiteFrame, siteMenu, siteName, siteNames } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { Frame } from "@/platform/shell/frame";
import { siteNav } from "@/platform/shell/nav";
import { Arriving } from "./arriving";
import { siteCounts } from "./counts";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const [{ id }, t] = await Promise.all([params, getTranslations("site.gone"), requireMember()]);
  const name = (await withoutQueryValues(siteNames())).find((one) => one.id === id)?.name;
  // Not siteName(): "not found" thrown here would leave the page without any title. No "%s": it has no page either.
  if (!name) return { title: { default: t("title"), template: `${t("title")}, Echolot` } };
  return { title: { default: name, template: `%s, ${name}, Echolot` } };
}

export default async function SiteLayout({ params, children }: Props & { children: ReactNode }) {
  const { id } = await params;
  // First the site: an address that is no site ends here.
  const [{ user }, name] = await Promise.all([requireMember(), siteName(id)]);
  const [all, { state, setup }, t] = await Promise.all([withoutQueryValues(siteNames()), siteMenu(id), getTranslations()]);
  return (
    <Frame user={user} nav={siteNav(id, t, state)} setup={setup} site={{ id, name, all }} counts={siteCounts(id)}>
      <SiteFrame id={id}>
        <LookOnOpen siteId={id} />
        <Arriving>{children}</Arriving>
      </SiteFrame>
    </Frame>
  );
}
