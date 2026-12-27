import { getFormatter, getTranslations } from "next-intl/server";
import { DayBars } from "@/components/day-bars";
import { Figure } from "@/components/figure";
import { NumberLink } from "@/platform/shell/calm";
import { FigureLink } from "@/platform/shell/figure-sheet";
import type { TrafficFigure } from "../metrics";
import type { Pair } from "../traffic";

export type Words = { t: Awaited<ReturnType<typeof getTranslations<"traffic">>>; format: Awaited<ReturnType<typeof getFormatter>> };

export const words = async (): Promise<Words> => ({ t: await getTranslations("traffic"), format: await getFormatter() });

/** "2026-12-20" as a date, the same in every zone: it is a day already. */
export const dayText = (day: string, { format }: Words, year = true) => format.dateTime(new Date(`${day}T12:00:00Z`), { day: "numeric", month: "short", ...(year && { year: "numeric" }), timeZone: "UTC" });

/** One in a row on a phone: a large number with its unit does not wrap and would run into the next one. */
export const FIGURES = "grid-cols-1 @md/main:grid-cols-2 @3xl/main:grid-cols-3";

export type Unit = "impressions" | "clicks" | "sessions" | "enquiries";

/** Where a figure's definition and the days behind it are; `to`: the last day of a window other than the newest one. */
export const figureHref = (siteId: string, metric: TrafficFigure, to?: string) => `/sites/${siteId}/traffic?figure=${metric}${to ? `&to=${to}` : ""}`;

/** A day Google gave nothing for is not drawn: a bar at zero would say that there was nothing. `isTitled`: off where the heading above says what is drawn. */
export function Days({ label, isTitled = true, days, from, to, words: w }: { label: string; isTitled?: boolean; days: { day: string; value: number }[]; from: string; to: string; words: Words }) {
  const missing = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1 - days.length;
  if (!days.length) return null;
  return (
    <div className="grid grid-cols-1 min-w-0 gap-2">
      {isTitled && <h3 className="text-sm font-medium">{label}</h3>}
      <DayBars label={`${label}, ${dayText(from, w)} – ${dayText(to, w)}`} points={days.map(({ day, value }) => ({ label: dayText(day, w, false), value }))} />
      {missing > 0 && <p className="text-xs text-muted-foreground">{w.t("missingDays", { count: missing })}</p>}
    </div>
  );
}

type Counted = { metric: TrafficFigure; label: string; unit: Unit; pair: Pair; /** What a counted zero reads instead of "0". */ none?: string; lead?: string };
/** The figures of a part that are not among the large ones, as lines of `Rows`: the name, the number that opens what it is counted from, and that of the days before. */
export const figureRows = (figures: Counted[], { siteId, collected, words: { t, format } }: { siteId: string; collected: number | null; words: Words }) =>
  figures.map(({ metric, label, unit, pair, none, lead }) => {
    const said = (count: number) => (count === 0 && none ? none : t(`unit.${unit}`, { count }));
    return {
      key: metric,
      cells: [
        <span key="name">{label}{lead && <span className="block text-xs text-muted-foreground">{lead}</span>}</span>,
        // Some values are words.
        <span key="now" className="block whitespace-normal @3xl/main:whitespace-nowrap">
          <NumberLink metric={metric} href={figureHref(siteId, metric)} label={label} value={collected !== null ? t("collected", { days: collected }) : pair.now === null ? t("noData") : said(pair.now)} />
        </span>,
        <span key="before" className="block whitespace-normal @3xl/main:whitespace-nowrap">{pair.before === null ? t("noData") : pair.before === 0 && none ? none : format.number(pair.before)}</span>,
      ],
    };
  });

/**
 * One count with its unit, the days before and the day the data reach. Nothing to show says why; it is never a zero.
 * `collected`: how many of the 28 days there are, when not all of them; then they are said in place of the figure.
 */
export function Count({ metric, href, label, unit, pair, collected, until, words: w, none, lead }: { metric: TrafficFigure; href: string; label: string; unit: Unit; pair: Pair; collected: number | null; until: string; words: Words; /** What a counted zero reads instead of "0". */ none?: string; lead?: string }) {
  const { t } = w;
  const value = collected !== null ? t("collected", { days: collected }) : pair.now === null ? t("noData") : pair.now === 0 && none ? none : t(`unit.${unit}`, { count: pair.now });
  const before = collected !== null ? undefined : pair.before === null ? t("noBefore") : t("before", { value: pair.before === 0 && none ? none : t(`unit.${unit}`, { count: pair.before }) });
  const inWords = collected !== null || pair.now === null || (pair.now === 0 && !!none);
  return (
    <Figure
      label={label}
      // A string keeps the unit small beside the number; words in place of a figure are set as text.
      value={inWords ? <span className="text-base whitespace-normal text-text-secondary">{value}</span> : value}
      note={
        <>
          {[lead, before, t("until", { when: dayText(until, w) })].filter(Boolean).join(" ")} <FigureLink metric={metric} href={href} />
        </>
      }
    />
  );
}
