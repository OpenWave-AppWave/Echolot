"use client";
// Synced from design-system/ by design-system/sync.mjs. Do not edit here: change the design system and sync.

import { cn } from "cn";
import { useFormatter, useTranslations } from "next-intl";
import { type KeyboardEvent, type PointerEvent, useId, useState } from "react";
import { scale } from "./day-bars";

export type RatePoint = {
  /** The calendar day of the measurement, "2026-12-22". One measurement a day. */
  date: string;
  /** Zero or more. Null: the measurement was due and there is no result, so the line has a gap. */
  value: number | null;
  /** The result as it is read, with its basis: "45% (9 z 20 odpowiedzi)"; for a missing one, why it is missing. */
  text?: string;
};
export type RateEvent = { date: string; label: string };
export type RateReference = { value: number; /** "punkt zero" */ label: string; /** The range of noise around it, with its name in words. */ noise?: { low: number; high: number; label: string } };

type RateLineProps = {
  /** What the line measures and in what unit: the name of the plot and the caption of the table. */
  label: string;
  points: RatePoint[];
  /** A short unit that does not inflect: "%", "pkt". */
  unit?: string;
  reference?: RateReference;
  events?: RateEvent[];
  /** Today's calendar day: the axis reaches it and marks it. */
  today?: string;
  /** The last measurement is still running: a dashed segment to a hollow point. */
  running?: boolean;
  /** Shown in place of the plot when there is no result at all. */
  emptyNote: string;
  className?: string;
} & ({ name?: never; second?: never } | { /** The name of the first line, needed only beside a second one. */ name: string; /** Only for a direct comparison. */ second: { name: string; points: RatePoint[] } });

/** The height the values are drawn in: the plot of 192 px less the 4 px between zero and the axis. */
const HEIGHT = 188;
const LINE = 16;

const dayOf = (date: string) => Date.parse(date) / 86_400_000;
const byDate = <T extends { date: string }>(items: T[]) => items.toSorted((a, b) => dayOf(a.date) - dayOf(b.date));

/** Where a day stands between the first and the last one, 0 to 100. A single day stands in the middle. */
export function timeAxis(dates: string[]) {
  const days = dates.map(dayOf);
  const from = Math.min(...days);
  const to = Math.max(...days);
  return { from, to, at: (day: number) => (to === from ? 50 : ((day - from) / (to - from)) * 100) };
}

/** The days that get a tick: each one up to 31 days, one a week up to half a year, then the first of each month. */
export function axisTicks(from: number, to: number) {
  const span = to - from;
  if (span <= 183) {
    const step = span < 31 ? 1 : 7;
    return Array.from({ length: Math.floor(span / step) + 1 }, (_, i) => from + i * step);
  }
  const first = new Date(from * 86_400_000);
  const ticks: number[] = [];
  for (let month = first.getUTCMonth() + (first.getUTCDate() > 1 ? 1 : 0); ; month++) {
    const day = Date.UTC(first.getUTCFullYear(), month, 1) / 86_400_000;
    if (day > to) return ticks;
    ticks.push(day);
  }
}

/** Results in a row, cut where one is missing: each run is one unbroken line. */
export function runsOf<P extends { value: number | null }>(points: P[]) {
  const runs: (P & { value: number })[][] = [];
  let isOpen = false;
  for (const point of points) {
    if (point.value === null) isOpen = false;
    else {
      if (!isOpen) runs.push([]);
      runs.at(-1)!.push({ ...point, value: point.value });
      isOpen = true;
    }
  }
  return runs;
}

/** The days the readout can stand on: each measurement and each event, a shared day once. */
export function stopsOf(first: RatePoint[], second: RatePoint[] = [], events: RateEvent[] = []) {
  const days = [...new Set(byDate([...first, ...second, ...events]).map(({ date }) => date))];
  return days.map((date) => ({
    date,
    first: first.find((p) => p.date === date),
    second: second.find((p) => p.date === date),
    events: events.filter((e) => e.date === date).map(({ label }) => label),
  }));
}

/** Which positions get their date when a label takes `width` of the axis: the last, the first, then what still fits. */
export function labelled(positions: number[], width: number) {
  // A label slides from left-aligned at 0 to right-aligned at 100, so it never leaves the axis.
  const start = (i: number) => positions[i] * (1 - width / 100);
  const chosen: number[] = [];
  for (const i of [positions.length - 1, ...positions.keys()]) {
    if (i >= 0 && chosen.every((other) => Math.abs(start(other) - start(i)) >= width)) chosen.push(i);
  }
  return chosen.sort((a, b) => a - b);
}

/** Tops for labels centred on `at`, moved apart until none covers another and all stay inside the height. */
export function spread(labels: { at: number; size: number }[], height: number) {
  const order = [...labels.keys()].sort((a, b) => labels[a].at - labels[b].at);
  const tops = labels.map(({ at, size }) => at - size / 2);
  let edge = 0;
  for (const i of order) {
    tops[i] = Math.max(tops[i], edge);
    edge = tops[i] + labels[i].size;
  }
  edge = height;
  for (const i of order.reverse()) {
    tops[i] = Math.min(tops[i], edge - labels[i].size);
    edge = tops[i];
  }
  return tops;
}

/**
 * RateLine (DESIGN.md, chart grammar: a rate over time is a line without a fill). 2 to 60 measurements at uneven dates,
 * each at its real place on the day axis. The page gives the title with the measure and the unit.
 * The reference level is dashed, with its name at its end; the range of noise is a quiet band around it. An event is an
 * upright rule with a 6 px square; its label is in the readout. The readout states the last measurement, or the day under
 * the pointer or the keys. A second line, for a direct comparison only, has square points and its name at its end.
 * States: line · one result (a point and one sentence) · a missing result (a gap, never zero) · still running (dashed
 * segment, hollow point) · nothing at all (`emptyNote`) · a day under the pointer or the keys (ink rule, larger points)
 * · focus (ring). The plot is one focus stop: ←/→, Home/End. The numbers are a table behind "Pokaż tabelę". No motion.
 */
export function RateLine({ label, points: given, unit, reference, events = [], today, running = false, name, second: other, emptyNote, className }: RateLineProps) {
  const t = useTranslations("rate");
  const chart = useTranslations("chart");
  const format = useFormatter();
  const id = useId();
  const [active, setActive] = useState<number | null>(null);
  const [table, setTable] = useState(false);

  const points = byDate(given);
  const compared = byDate(other?.points ?? []);
  const results = [points, compared].map((all) => all.flatMap(({ value }) => (value === null ? [] : [value])));
  if (!results.flat().length) return <p className={cn("text-sm text-text-secondary", className)}>{emptyNote}</p>;

  const stops = stopsOf(points, compared, events);
  const { from, to, at } = timeAxis([...stops.map(({ date }) => date), ...(today ? [today] : [])]);
  const x = (date: string) => at(dayOf(date));
  const noise = reference?.noise && { ...reference.noise, high: unit === "%" ? Math.min(100, reference.noise.high) : reference.noise.high };
  const { top, ticks } = scale(Math.max(...results.flat(), reference?.value ?? 0, noise?.high ?? 0));
  const y = (value: number) => 100 - (value / top) * 100;

  const hasYears = new Date(from * 86_400_000).getUTCFullYear() !== new Date(to * 86_400_000).getUTCFullYear();
  const day = (date: string) => format.dateTime(new Date(date), { day: "numeric", month: "short", year: hasYears ? "numeric" : undefined, timeZone: "UTC" });
  const number = (value: number) => (unit === "%" ? format.number(value / 100, { style: "percent", maximumFractionDigits: 1 }) : `${format.number(value, { maximumFractionDigits: 2 })}${unit ? `\u00a0${unit}` : ""}`);
  const said = (point: RatePoint) => point.text ?? (point.value === null ? t("noData") : number(point.value));
  const last = [...points, ...compared].reduce((a, b) => (dayOf(b.date) > dayOf(a.date) ? b : a)).date;
  const isRunning = (date: string) => running && date === last;
  const dayName = (date: string) => (isRunning(date) ? chart("running", { day: day(date) }) : day(date));
  const readoutOf = (stop: (typeof stops)[number]) =>
    [stop.first && (other ? `${name} ${said(stop.first)}` : said(stop.first)), stop.second && `${other!.name} ${said(stop.second)}`].filter(Boolean).join(", ");

  const shown = active === null ? stops.find(({ date }) => date === last)! : stops[active];
  const series = [
    { runs: runsOf(points), stroke: "stroke-chart-1", fill: "bg-chart-1", edge: "border-chart-1", text: "text-chart-1", shape: "rounded-full", name },
    { runs: runsOf(compared), stroke: "stroke-chart-2", fill: "bg-chart-2", edge: "border-chart-2", text: "text-chart-2", shape: "", name: other?.name },
  ].filter(({ runs }) => runs.length);
  // Past 31 measurements the points would touch: only the last, the lone and the active ones are drawn.
  const isDense = Math.max(points.length, compared.length) > 31;

  const ends = [
    ...(other ? series.map((s) => ({ key: s.name!, at: (y(s.runs.at(-1)!.at(-1)!.value) / 100) * HEIGHT, size: LINE, lines: [{ text: s.name!, tone: s.text }] })) : []),
    ...(reference
      ? [{ key: "reference", at: (y(reference.value) / 100) * HEIGHT, size: noise ? 2 * LINE : LINE, lines: [{ text: reference.label, tone: "text-text-secondary" }, ...(noise ? [{ text: noise.label, tone: "text-muted-foreground" }] : [])] }]
      : []),
  ];
  const tops = spread(ends, HEIGHT);

  const dates = [...new Set([...points, ...compared].map((p) => p.date).concat(today ?? []))].sort();
  const narrow = labelled(dates.map(x), hasYears ? 40 : 24);
  const wide = labelled(dates.map(x), hasYears ? 24 : 15);

  const move = (e: KeyboardEvent) => {
    const end = stops.length - 1;
    const next = { ArrowLeft: (active ?? end + 1) - 1, ArrowRight: (active ?? -1) + 1, Home: 0, End: end }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setActive(Math.min(end, Math.max(0, next)));
  };
  const point = (e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const place = ((e.clientX - box.left) / box.width) * 100;
    setActive(stops.reduce((best, { date }, i) => (Math.abs(x(date) - place) < Math.abs(x(stops[best].date) - place) ? i : best), 0));
  };

  return (
    <figure className={cn("@container/rate grid gap-5", className)}>
      {/* The room for the longest readout is kept, so the plot does not move under the pointer. */}
      <div id={`${id}-readout`} aria-live="polite" className={cn("grid content-end gap-x-3 text-sm text-text-secondary tabular-nums [overflow-wrap:anywhere]", events.length ? "min-h-15 @xl/rate:min-h-10" : "min-h-10 @xl/rate:min-h-5")}>
        {(shown.first || shown.second) && <p>{active === null ? t("last", { day: dayName(shown.date), value: readoutOf(shown) }) : chart("readout", { day: dayName(shown.date), value: readoutOf(shown) })}</p>}
        {active !== null && shown.events.length > 0 && (
          <p className="flex items-baseline gap-x-2">
            <span aria-hidden className="size-1.5 shrink-0 -translate-y-px bg-foreground" />
            {shown.first || shown.second ? shown.events.join(", ") : chart("readout", { day: day(shown.date), value: shown.events.join(", ") })}
          </p>
        )}
      </div>
      <div className={cn("grid gap-x-2", ends.length ? "grid-cols-[auto_minmax(0,1fr)_minmax(0,auto)]" : "grid-cols-[auto_minmax(0,1fr)]")}>
        <div aria-hidden className="relative h-47 text-xs text-muted-foreground tabular-nums">
          {ticks.map((v) => (
            <span key={`w${v}`} className="invisible block h-0 overflow-hidden whitespace-nowrap">
              {number(v)}
            </span>
          ))}
          {ticks.map((v) => (
            <span key={v} className="absolute right-0 -translate-y-1/2 whitespace-nowrap" style={{ top: `${y(v)}%` }}>
              {number(v)}
            </span>
          ))}
        </div>
        <div
          role="group"
          tabIndex={0}
          aria-label={label}
          aria-describedby={`${id}-readout ${reference ? `${id}-reference ` : ""}${id}-keys`}
          onKeyDown={move}
          onFocus={() => setActive((a) => a ?? stops.findIndex(({ date }) => date === last))}
          onBlur={() => setActive(null)}
          onPointerDown={point}
          onPointerMove={point}
          // A finger that lifts leaves too: the day it chose stays until the plot loses focus.
          onPointerLeave={(e) => e.pointerType === "mouse" && setActive(null)}
          className="relative h-48 touch-pan-y border-b border-foreground outline-offset-4"
        >
          <div aria-hidden className="absolute inset-x-0 top-0 h-47">
            {noise && <span className="absolute inset-x-0 bg-foreground/8" style={{ top: `${y(noise.high)}%`, bottom: `${100 - y(Math.max(0, noise.low))}%` }} />}
            {ticks.map((v) => (
              <span key={v} className="absolute inset-x-0 border-t border-border" style={{ top: `${y(v)}%` }} />
            ))}
            {reference && <span className="absolute inset-x-0 border-t border-dashed border-muted-foreground" style={{ top: `${y(reference.value)}%` }} />}
            {stops.map(({ date, events: here }) =>
              here.length ? (
                <span key={date} className="absolute inset-y-0 border-l border-input" style={{ left: `${x(date)}%` }}>
                  <span className="absolute top-0 left-[-0.5px] size-1.5 -translate-x-1/2 -translate-y-full bg-foreground" />
                </span>
              ) : null,
            )}
            {active !== null && <span className="absolute inset-y-0 border-l border-foreground" style={{ left: `${x(shown.date)}%` }} />}
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
              {series.flatMap(({ runs, stroke }) =>
                runs.flatMap((run) => {
                  const isTail = isRunning(run.at(-1)!.date);
                  const d = (part: typeof run) => `M${part.map((p) => `${x(p.date)} ${y(p.value)}`).join("L")}`;
                  const line = isTail ? run.slice(0, -1) : run;
                  return [
                    line.length > 1 && <path key={`${stroke}${run[0].date}`} d={d(line)} fill="none" className={stroke} strokeWidth={1.75} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />,
                    isTail && run.length > 1 && <path key={`${stroke}tail`} d={d(run.slice(-2))} fill="none" className={stroke} strokeWidth={1.75} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />,
                  ];
                }),
              )}
            </svg>
            {series.flatMap(({ runs, fill, edge, shape }, s) =>
              runs.flatMap((run, r) =>
                run.map((p, i) => {
                  const isActive = active !== null && p.date === shown.date;
                  if (isDense && !isActive && run.length > 1 && !(r === runs.length - 1 && i === run.length - 1)) return null;
                  return (
                    <span
                      key={`${s}${p.date}`}
                      className={cn("absolute -translate-x-1/2 -translate-y-1/2", isActive ? "size-2.5" : "size-1.5", shape, isRunning(p.date) ? cn("border-[1.5px] bg-background", edge, !isActive && "size-2") : fill)}
                      style={{ left: `${x(p.date)}%`, top: `${y(p.value)}%` }}
                    />
                  );
                }),
              ),
            )}
          </div>
          {/* The day axis: the baseline in ink, a tick per day, week or month, today's in the live colour. */}
          <div aria-hidden className="absolute inset-x-0 top-full">
            {axisTicks(from, to).map((d) => (
              <span key={d} className="absolute h-1 border-l border-foreground" style={{ left: `${at(d)}%` }} />
            ))}
            {today && <span className="absolute h-2 w-0.5 -translate-x-1/2 bg-brand-ink" style={{ left: `${x(today)}%` }} />}
          </div>
        </div>
        {/* What a line is stands at its end, outside the plot, so it never covers a result. */}
        {ends.length > 0 && (
          <div aria-hidden className="relative h-47 max-w-24 text-xs @xl/rate:max-w-44">
            {ends.flatMap(({ key, lines }) =>
              lines.map(({ text }) => (
                <span key={`${key}${text}`} className="invisible block h-0 truncate">
                  {text}
                </span>
              )),
            )}
            {ends.map(({ key, lines }, i) => (
              <span key={key} className="absolute inset-x-0" style={{ top: tops[i] }}>
                {lines.map(({ text, tone }) => (
                  <span key={text} className={cn("block truncate", tone)}>
                    {text}
                  </span>
                ))}
              </span>
            ))}
          </div>
        )}
        {[
          { key: "narrow", show: "@xl/rate:hidden", labels: narrow },
          { key: "wide", show: "hidden @xl/rate:block", labels: wide },
        ].map((row) => (
          <div key={row.key} aria-hidden className={cn("relative col-start-2 mt-2.5 h-4 text-xs text-muted-foreground tabular-nums", row.show)}>
            {row.labels.map((i) => (
              <span key={dates[i]} className="absolute whitespace-nowrap" style={{ left: `${x(dates[i])}%`, transform: `translateX(-${x(dates[i])}%)` }}>
                {dates[i] === today ? chart("today") : day(dates[i])}
              </span>
            ))}
          </div>
        ))}
      </div>
      {reference && (
        <p id={`${id}-reference`} className="sr-only">
          {reference.label}: {number(reference.value)}.{noise && ` ${noise.label}: ${number(noise.low)}–${number(noise.high)}.`}
        </p>
      )}
      <p id={`${id}-keys`} className="sr-only">
        {t("keys")}
      </p>
      {results.every((all) => all.length < 2) && <figcaption className="text-sm text-text-secondary">{t("one")}</figcaption>}
      <div>
        <button type="button" aria-expanded={table} aria-controls={`${id}-table`} onClick={() => setTable((v) => !v)} className="relative text-xs text-text-secondary underline underline-offset-4 after:absolute after:inset-x-0 after:top-1/2 after:h-10 after:-translate-y-1/2 after:content-[''] hover:text-foreground pointer-coarse:after:h-11">
          {chart(table ? "hideTable" : "showTable")}
        </button>
      </div>
      {/* Hidden by a box around it: a table does not shrink to 1 px on its own and would widen a phone page. */}
      <div id={`${id}-table`} className={table ? undefined : "sr-only"}>
        <table className="w-full max-w-2xl text-left text-sm tabular-nums [overflow-wrap:anywhere]">
          <caption className="sr-only">{label}</caption>
          <thead>
            <tr className="border-b border-foreground align-bottom [&>th]:py-1 [&>th]:pr-4 [&>th]:font-medium">
              <th scope="col">{t("day")}</th>
              <th scope="col">{name ?? t("result")}</th>
              {other && <th scope="col">{other.name}</th>}
              {events.length > 0 && <th scope="col">{t("events")}</th>}
            </tr>
          </thead>
          <tbody>
            {stops.map((stop) => (
              <tr key={stop.date} className="border-b border-border align-top [&>*]:py-1 [&>*]:pr-4">
                <th scope="row" className="font-normal whitespace-nowrap text-text-secondary">
                  {dayName(stop.date)}
                </th>
                <td>{stop.first && said(stop.first)}</td>
                {other && <td>{stop.second && said(stop.second)}</td>}
                {events.length > 0 && <td>{stop.events.join(", ")}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
