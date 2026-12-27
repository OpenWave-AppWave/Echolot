import { getFormatter, getTranslations } from "next-intl/server";
import type { LiveSource } from "@/platform/db/schema";
import type { BotFigure } from "../metrics";
import { isLogStale } from "../silence";

export async function wordsOf(timeZone: string) {
  const [t, format, name] = await Promise.all([getTranslations("botLogs"), getFormatter(), getTranslations("metrics")]);
  const day = (value: string) => format.dateTime(new Date(`${value}T12:00:00Z`), { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return {
    t, format, day,
    nameOf: (figure: BotFigure) => name(`${figure}.name`),
    /** The counts that are there. */
    parts: (counts: Record<string, number>) => Object.entries(counts).flatMap(([part, count]) => (count ? t(`part.${part}`, { count }) : [])).join(", "),
    at: (value: Date) => format.dateTime(value, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone }),
    /** Why a sender of this website brings nothing, though it has called once. Null: nothing is wrong with it. */
    trouble(source: { kind: LiveSource; heartbeatAt: Date | null; writtenAt: Date | null; silentSince: Date | null } | null) {
      if (source?.silentSince) return t("silent", { when: this.at(source.silentSince) });
      if (!source?.heartbeatAt || !isLogStale(source, new Date())) return null;
      return source.writtenAt ? t("stale", { when: this.at(source.writtenAt) }) : t("noLog");
    },
    period: (one: { from: string; to: string }) => (one.from === one.to ? day(one.from) : t("period", { from: day(one.from), to: day(one.to) })),
    /** A cache in front of the server hides visits, so no number is the whole, and none found is no zero. */
    atLeast: (value: number) => (value ? t("atLeast", { count: value }) : t("none")),
  };
}
