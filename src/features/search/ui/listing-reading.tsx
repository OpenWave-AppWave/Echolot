import { and, eq } from "drizzle-orm";
import { getFormatter, getTranslations } from "next-intl/server";
import { Facts } from "@/components/facts";
import { db, withoutQueryValues } from "@/platform/db/client";
import { runPlan, site } from "@/platform/db/schema";
import { listingSeen } from "../view";

/** What the last reading of Maps said about the firm's listing, and when the next one comes. It buys no reading. */
export async function ListingReading({ siteId }: { siteId: string }) {
  const [t, format, seen, [found], [planned]] = await Promise.all([
    getTranslations(),
    getFormatter(),
    withoutQueryValues(listingSeen(siteId)),
    withoutQueryValues(db.select({ zone: site.timeZone, pausedAt: site.autoPausedAt }).from(site).where(eq(site.id, siteId))),
    withoutQueryValues(db.select({ at: runPlan.startsAt }).from(runPlan).where(and(eq(runPlan.siteId, siteId), eq(runPlan.kind, "positions")))),
  ]);
  if (!found) return null;
  const day = (at: Date, timeZone = found.zone) => format.dateTime(at, { dateStyle: "medium", timeZone });
  return (
    <div className="grid gap-2 text-sm" data-testid="listing-reading">
      <Facts
        items={[{
          key: "listing",
          label: t("positions.maps.listing"),
          value: !seen ? t("positions.notYet") : seen.url ? <a href={seen.url} target="_blank" rel="noopener noreferrer nofollow" className="underline underline-offset-4">{t("positions.maps.open")}<span className="sr-only"> ({t("register.newTab")})</span></a> : t("positions.sheet.notFound"),
          wide: true,
        }]}
      />
      {seen && <p className="text-xs text-muted-foreground">{t("positions.sheet.asOf", { when: day(new Date(`${seen.day}T12:00:00Z`), "UTC") })}</p>}
      <p className="text-text-secondary">{found.pausedAt ? t("positions.paused", { when: day(found.pausedAt) }) : planned ? t("costs.rhythm.nextTime", { when: day(planned.at) }) : null}</p>
    </div>
  );
}
