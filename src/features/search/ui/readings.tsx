import { getFormatter, getTranslations } from "next-intl/server";
import { eq } from "drizzle-orm";
import { db, withoutQueryValues } from "@/platform/db/client";
import { site } from "@/platform/db/schema";
import { ReadingsSwitch } from "./readings-switch";

/** Whether the paid reading of this site starts by itself. Everyone sees it; an administrator changes it. What it means is said once, at the end of the page of the costs. */
export async function ReadingsPanel({ siteId, admin }: { siteId: string; admin: boolean }) {
  const [t, format, [found]] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(db.select({ pausedAt: site.autoPausedAt, zone: site.timeZone }).from(site).where(eq(site.id, siteId)))]);
  if (!found) return null;
  const { pausedAt, zone } = found;
  return (
    <div className="grid max-w-[56ch] justify-items-start gap-1 text-sm" data-testid="readings-card">
      {admin ? <ReadingsSwitch siteId={siteId} on={!pausedAt} /> : <p>{t("positions.readings.title")}: <span className="font-medium">{t(pausedAt ? "positions.readings.off" : "positions.readings.on")}</span></p>}
      {pausedAt && <p className="text-xs text-muted-foreground">{t("positions.paused", { when: format.dateTime(pausedAt, { day: "numeric", month: "short", year: "numeric", timeZone: zone }) })}</p>}
    </div>
  );
}
