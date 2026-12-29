import { and, eq, inArray } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import { SectionTabs } from "@/components/section-tabs";
import { db, withoutQueryValues } from "@/platform/db/client";
import { MEASUREMENTS, run } from "@/platform/db/schema";
import { placesNow } from "./headline";

/** What the page about Google is made of: the places in the results, those in Maps for a firm that is read there, and the links once a measurement gathered them. */
export async function GoogleTabs({ siteId, current }: { siteId: string; current: "google" | "maps" | "links" }) {
  const [t, maps, [measured]] = await Promise.all([
    getTranslations("positions"),
    placesNow(siteId, "maps"),
    withoutQueryValues(db.select({ id: run.id }).from(run).where(and(eq(run.siteId, siteId), inArray(run.kind, [...MEASUREMENTS]), inArray(run.status, ["done", "partial"]))).limit(1)),
  ]);
  const hrefs = { google: `/sites/${siteId}/google`, maps: `/sites/${siteId}/google?surface=maps`, links: `/sites/${siteId}/google/links` };
  const tabs = (["google", ...(maps?.phrases.length ? ["maps" as const] : []), ...(measured ? ["links" as const] : [])] as const).map((of) => ({ href: hrefs[of], label: t(`tab.${of}`) }));
  return tabs.length > 1 && <SectionTabs label={t("tabs")} current={hrefs[current]} tabs={tabs} />;
}
