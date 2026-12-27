import { eq } from "drizzle-orm";
import { getFormatter, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { requireMember } from "@/platform/auth/session";
import { db, withoutQueryValues } from "@/platform/db/client";
import { site } from "@/platform/db/schema";
import { cycleDue } from "../plan";
import { RhythmSelect } from "./rhythm-select";

/** Whether the measurement repeats itself and when it would be the first time, as `planCycles` will plan it. Null before point zero. */
async function rhythmOf(siteId: string, now: Date) {
  const [about] = await db.select({ zone: site.timeZone, since: site.measureSince }).from(site).where(eq(site.id, siteId));
  const first = about && (await cycleDue(siteId, about.zone, about.since ?? now));
  return first ? { isOn: !!about.since, zone: about.zone, first } : null;
}

/** Whether the whole measurement repeats itself. Everyone sees it; an admin changes it. `estimate`: what the next one costs, in words. */
export async function Rhythm({ siteId, estimate }: { siteId: string; estimate: ReactNode }) {
  const [{ user }, t, format, found] = await Promise.all([requireMember(), getTranslations("costs.repeat"), getFormatter(), withoutQueryValues(rhythmOf(siteId, new Date()))]);
  if (!found) return null;
  const { isOn, zone, first } = found;
  if (user.role !== "admin") return <p>{t("label")}: <span className="font-medium">{t(isOn ? "on" : "off")}</span></p>;
  return <RhythmSelect siteId={siteId} isOn={isOn} about={<>{t("body")} <strong className="font-medium text-foreground">{t("first", { when: format.dateTime(first, { dateStyle: "long", timeStyle: "short", timeZone: zone }) })}</strong>{estimate}</>} />;
}
