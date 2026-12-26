import { getFormatter, getTranslations } from "next-intl/server";
import { PLACES_READ } from "@/platform/db/schema";
import { type Baseline, DAYS_NEEDED, type Place, type Read } from "../history";
import type { TopicPlaces } from "../view";

/** How the screens of positions say what was read. */
export async function words() {
  const [t, format] = await Promise.all([getTranslations(), getFormatter()]);
  const day = (value: string) => format.dateTime(new Date(`${value}T12:00:00Z`), { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const place = (value: Place) => t(value === "past10" ? "positions.past10" : `audit.range.${value}`);
  return {
    t,
    format,
    day,
    place,
    /** The same without words, for a chip. */
    short: (value: Place) => (value === "past10" ? "11+" : value === "beyond" ? "21+" : place(value)),
    /** One reading. Where fewer than 20 places were given, the absence is known only that far. */
    reading: ({ rank, depth }: Pick<Read, "rank" | "depth">) => (rank !== null ? t("positions.sheet.place", { rank }) : depth !== null && depth < PLACES_READ ? t("positions.notInFirst", { depth }) : t("audit.range.beyond")),
    baseline: ({ kind, place: at, days, from, to }: Baseline) => t(`positions.reference.${kind}`, { place: place(at), days, from: day(from), to: day(to) }),
    topic: ({ best, hits, of, all, collected }: TopicPlaces) => (best ? `${place(best)}, ${t("positions.topicOf", { hits, of })}${all > of ? `. ${t("positions.headline.few", { count: all - of })}` : ""}` : t("positions.collected", { count: collected, of: DAYS_NEEDED })),
  };
}
export type Words = Awaited<ReturnType<typeof words>>;
