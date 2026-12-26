import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/page-header";
import { AddSite, siteNames, SitesList } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("nav"))("allSites") };
}

export default async function SitesPage() {
  await requireMember();
  const [t, sites] = await Promise.all([getTranslations(), withoutQueryValues(siteNames())]);
  return (
    <>
      {/* An empty list has the button in its own place. */}
      <PageHeader title={t("nav.allSites")} actions={sites.length > 0 && <AddSite label={t("addSite.title")} />} />
      <SitesList />
    </>
  );
}
