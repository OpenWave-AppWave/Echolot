import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { PageCitations } from "@/features/answers";
import { wrongStatements } from "@/features/answers/server";
import { PageInBing } from "@/features/bing";
import { PageBots } from "@/features/bot-logs";
import { PageTasks } from "@/features/score-report";
import { PageGroups, PagePhrases } from "@/features/search";
import { PageAbout, pageOfSite } from "@/features/site-audit";
import { openDisagreements } from "@/features/sites";
import { withoutQueryValues } from "@/platform/db/client";
import { AddressSheet } from "@/platform/shell/address-sheet";

/** The one sheet about a page of the website, on any screen that names one: `?page=` opens it. Each feature gives its part. */
export async function SitePage({ id, search, here }: { id: string; search: Record<string, string | string[] | undefined>; /** The screen behind it. */ here: string }) {
  if (typeof search.page !== "string" || !z.uuid().safeParse(id).success) return null;
  const page = await withoutQueryValues(pageOfSite(id, search.page));
  if (!page) return null;
  const t = await getTranslations();
  const rest = new URLSearchParams(Object.entries(search).flatMap(([name, value]) => (name !== "page" && typeof value === "string" ? [[name, value]] : []))).toString();
  const name = page.address === "/" ? t("audit.home") : page.address;
  return (
    <AddressSheet key={page.address} id={`page-${page.address}`} name={name} title={name} about={t("page.about")} back={`${here}${rest ? `?${rest}` : ""}`}>
      <PageAbout siteId={id} page={page} joined={{ wrongStatements, openDisagreements }}>
        <PageTasks siteId={id} isPage={page.is} />
        <PageCitations siteId={id} isPage={page.is} />
        <PagePhrases siteId={id} isPage={page.is} />
        <PageGroups siteId={id} isPage={page.is} />
        <PageInBing siteId={id} isPage={page.is} />
        <PageBots siteId={id} address={page.address} />
      </PageAbout>
    </AddressSheet>
  );
}
