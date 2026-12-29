import { eq } from "drizzle-orm";
import { getFormatter, getTranslations } from "next-intl/server";
import { cache } from "react";
import type { RoundTask, RoundView } from "@/lib/comparison";
import { db, withoutQueryValues } from "@/platform/db/client";
import type { RivalChange } from "@/platform/db/rivals";
import { site } from "@/platform/db/schema";
import { rivalWords } from "@/platform/shell/rival-words";

/** How the screens of a round say a day, by the clock of the site. */
export const roundWords = cache(async (siteId: string) => {
  const [t, format, [about]] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(db.select({ timeZone: site.timeZone, language: site.language }).from(site).where(eq(site.id, siteId)))]);
  const timeZone = about?.timeZone ?? "UTC";
  return { t, format, timeZone, /** Of what the website and its customers say. */ language: about?.language ?? "und", long: (at: Date) => format.dateTime(at, { day: "numeric", month: "long", timeZone }), short: (at: Date) => format.dateTime(at, { day: "numeric", month: "short", timeZone }) };
});
export type RoundWords = Awaited<ReturnType<typeof roundWords>>;
/** Which competitor did what. */
export const rivalText = (one: RivalChange, words: RoundWords) => {
  const { who, what } = rivalWords(one, words);
  return `${who}: ${what}`;
};
/** Its day, or the two readings between which it happened. */
export const rivalWhen = ({ at, from, to }: RivalChange, { t, short }: RoundWords) => {
  const day = (when: string) => short(new Date(when));
  return at ? day(at) : from ? t("rounds.rivals.between", { from: day(from), to: day(to) }) : t("rounds.rivals.seen", { when: day(to) });
};

/** Where a round stands whose tasks are closed, and the one way on. `isQuiet`: nothing has to be done, so the way is no main button. `note`: what else a person should know, `isFolded` when only how it is counted. */
export async function roundStep(siteId: string, { number, state, held, dueAt, tasks, isSecondWait }: RoundView, now = new Date()) {
  const { t, long } = await roundWords(siteId);
  const round = { href: `/sites/${siteId}/round`, label: t("rounds.wait.see"), isQuiet: true, note: held || state === "judged" ? null : { text: t(isSecondWait ? "rounds.wait.again" : "rounds.wait.why"), isFolded: !isSecondWait } };
  if (state === "judged") return { ...round, said: t("rounds.result.title", { number }), label: t("rounds.wait.seeResult"), isQuiet: false };
  if (held === "running") return { ...round, said: t("rounds.wait.running") };
  if (held) return { ...round, note: held === "off" ? { text: t("rounds.wait.offHelp"), isFolded: false } : null, said: t(`rounds.wait.${held}`), href: `/sites/${siteId}/cost`, label: t("rounds.wait.offLink"), isQuiet: false };
  // A day that has passed is no promise: the measurement starts any moment.
  if (!dueAt || dueAt <= now) return { ...round, said: t("rounds.progress", { number, done: tasks.length, of: tasks.length }) };
  return { ...round, said: t("rounds.wait.title", { date: long(dueAt) }) };
}

const WORDS = ["helped", "no_change", "worse", "too_early", "unknown"] as const;
/** The result in one sentence, counted from the verdicts. */
export function saidOf(tasks: Pick<RoundTask, "verdict">[], t: RoundWords["t"]) {
  const said = WORDS.flatMap((word) => {
    const count = tasks.filter(({ verdict }) => verdict?.word === word).length;
    return count ? [t(`rounds.result.${word}`, { count })] : [];
  }).join(", ");
  return said ? `${said[0].toLocaleUpperCase()}${said.slice(1)}.` : t("rounds.result.nothing");
}
