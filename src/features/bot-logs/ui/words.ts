import { getFormatter, getTranslations } from "next-intl/server";
import type { BotFigure } from "../metrics";

export async function wordsOf(timeZone: string) {
  const [t, format, name] = await Promise.all([getTranslations("botLogs"), getFormatter(), getTranslations("metrics")]);
  const day = (value: string) => format.dateTime(new Date(`${value}T12:00:00Z`), { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return {
    t, format, day,
    nameOf: (figure: BotFigure) => name(`${figure}.name`),
    /** The counts that are there. */
    parts: (counts: Record<string, number>) => Object.entries(counts).flatMap(([part, count]) => (count ? t(`part.${part}`, { count }) : [])).join(", "),
    at: (value: Date) => format.dateTime(value, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone }),
    period: (one: { from: string; to: string }) => (one.from === one.to ? day(one.from) : t("period", { from: day(one.from), to: day(one.to) })),
    /** A cache in front of the server hides visits, so no number is the whole, and none found is no zero. */
    atLeast: (value: number) => (value ? t("atLeast", { count: value }) : t("none")),
  };
}
