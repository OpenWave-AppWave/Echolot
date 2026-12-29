import { eq } from "drizzle-orm";
import { getFormatter, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { requireMember } from "@/platform/auth/session";
import { db, withoutQueryValues } from "@/platform/db/client";
import { site } from "@/platform/db/schema";
import { usd } from "@/lib/metrics";
import { cycleDue } from "../plan";
import { comparisonEstimate, FIRMS_MOST, firmsOf } from "../rivals";
import { CompareRivals } from "./compare-rivals";
import { RhythmSelect } from "./rhythm-select";

/** Whether the measurement repeats itself and when it would be the first time, as `planCycles` will plan it. Null before point zero. */
async function rhythmOf(siteId: string, now: Date) {
  const [about] = await db.select({ zone: site.timeZone, since: site.measureSince, pausedAt: site.autoPausedAt }).from(site).where(eq(site.id, siteId));
  const first = about && (await cycleDue(siteId, about.zone, about.since ?? now));
  return first ? { isOn: !!about.since, isHeld: !!about.pausedAt, zone: about.zone, first } : null;
}

/** What a comparison of competitors reads and what it adds to the cost. The yes holds for firms that join the list later, so the most is said as well. */
async function ComparisonCost({ siteId }: { siteId: string }) {
  const [t, format, firms] = await Promise.all([getTranslations("costs.repeat.rivals"), getFormatter(), withoutQueryValues(firmsOf(siteId))]);
  const cost = (count: number) => format.number(comparisonEstimate(count), { ...usd, maximumFractionDigits: 2 });
  return <>{t("about")} {firms > 0 && firms < FIRMS_MOST && `${t("now", { firms, cost: cost(firms) })} `}{t("most", { firms: FIRMS_MOST, cost: cost(FIRMS_MOST) })}</>;
}

/** Repeating was on before competitors were compared: the new paid readings wait for an admin's yes to this text. Nothing for anybody else, and once it was given. */
export async function ComparisonYes({ siteId }: { siteId: string }) {
  const [{ user }, [about]] = await Promise.all([requireMember(), withoutQueryValues(db.select({ since: site.measureSince, rivalsSince: site.rivalsSince }).from(site).where(eq(site.id, siteId)))]);
  if (user.role !== "admin" || !about?.since || about.rivalsSince) return null;
  return (
    <div className="grid max-w-[56ch] justify-items-start gap-3 text-sm" data-testid="compare-rivals">
      <p><ComparisonCost siteId={siteId} /></p>
      <CompareRivals siteId={siteId} />
    </div>
  );
}

/** Whether the whole measurement repeats itself. Everyone sees it; an admin changes it. `estimate`: what the next one costs, in words. */
export async function Rhythm({ siteId, estimate }: { siteId: string; estimate: ReactNode }) {
  const [{ user }, t, format, found] = await Promise.all([requireMember(), getTranslations("costs"), getFormatter(), withoutQueryValues(rhythmOf(siteId, new Date()))]);
  if (!found) return null;
  const { isOn, isHeld, zone, first } = found;
  if (user.role !== "admin") return <p>{t("repeat.label")}: <span className="font-medium">{t(isOn ? "repeat.on" : "repeat.off")}</span></p>;
  return (
    <div className="grid gap-4">
      <RhythmSelect siteId={siteId} isOn={isOn} about={<>{t("repeat.body")} <strong className="font-medium text-foreground">{isHeld ? t("next.repeats_held") : t("repeat.first", { when: format.dateTime(first, { dateStyle: "long", timeStyle: "short", timeZone: zone }) })}</strong>{estimate}<span className="block"><ComparisonCost siteId={siteId} /></span></>} />
      <ComparisonYes siteId={siteId} />
    </div>
  );
}
