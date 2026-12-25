import { getFormatter, getTranslations } from "next-intl/server";
import { eq } from "drizzle-orm";
import { Panel } from "@/components/panel";
import { db, withoutQueryValues } from "@/platform/db/client";
import { site } from "@/platform/db/schema";
import { ReadingsSwitch } from "./readings-switch";

/** Whether the paid reading of this site starts by itself. Everyone sees it; an administrator changes it. */
export async function ReadingsPanel({ siteId, admin }: { siteId: string; admin: boolean }) {
  const [t, format, [found]] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(db.select({ pausedAt: site.autoPausedAt, zone: site.timeZone }).from(site).where(eq(site.id, siteId)))]);
  if (!found) return null;
  const { pausedAt, zone } = found;
  return (
    <Panel title={t("positions.readings.title")} description={t("positions.readings.about")} data-testid="readings-card">
      <div className="grid gap-2">
        {admin ? <ReadingsSwitch siteId={siteId} on={!pausedAt} /> : <p className="text-sm font-medium">{t(pausedAt ? "positions.readings.off" : "positions.readings.on")}</p>}
        {pausedAt && <p className="text-sm text-text-secondary">{t("positions.paused", { when: format.dateTime(pausedAt, { day: "numeric", month: "short", year: "numeric", timeZone: zone }) })}</p>}
      </div>
    </Panel>
  );
}
