"use client";
// Synced from design-system/ by design-system/sync.mjs. Do not edit here: change the design system and sync.

import { cn } from "cn";
import { useFormatter, useTranslations } from "next-intl";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { flowEnds, type FlowLines, flowLines, type Point, travel } from "@/components/flow-lines";

/** Works now · finished · waits · works longer than usual · needs a person · not connected. */
export type FlowState = "live" | "done" | "waiting" | "late" | "attention" | "off";

type Row = {
  /** Unique in the whole map. */
  id: string;
  name: string;
  /** Opens the row's evidence. `opener` is the row's button: give it the focus back when the evidence closes. */
  onOpen: (opener: HTMLButtonElement) => void;
};
export type FlowSource = Row & {
  /** What the source gives, in a few words. */
  gives: string;
  /** Ids of the results that rest on it. */
  feeds: string[];
  /** The id of its last stored event: when it changes, one square travels along the line. Never set it from a timer. */
  lastEvent?: string | number;
  /** The one button of a source that needs a person. */
  action?: ReactNode;
} & (
    | { state: "live" | "done"; /** One count or date: "31 z 72 odpowiedzi". */ fact: ReactNode; note?: never }
    // These show the word of their state; `note` says what happened and takes the place of `gives`.
    | { state: "late"; fact: ReactNode; note: ReactNode }
    | { state: "waiting" | "attention" | "off"; fact?: never; note?: ReactNode }
  );
export type FlowStep = Row & { does: string; state: Exclude<FlowState, "off">; /** Without it the row shows the word of its state. */ fact?: ReactNode };
export type FlowResult = Row & {
  /** The question it answers. */
  asks: string;
  /** What is missing, or what it waits for. */
  note: ReactNode;
} & ({ /** 0 to 3; null while it is not counted. */ points: number | null } | { /** An effect: a count, no points; null while unknown. */ count: ReactNode | null });
export type FlowPart<T> = { title: string; /** One line under the title: "4 z 7 źródeł gotowe". */ note: ReactNode; rows: T[] };

const MARK: Record<FlowState, string> = {
  live: "bg-brand-ink",
  done: "bg-success",
  waiting: "bg-muted-foreground",
  late: "bg-warning",
  attention: "bg-destructive",
  off: "bg-background shadow-[inset_0_0_0_1px_var(--muted-foreground)]",
};
const FACT: Partial<Record<FlowState, string>> = { live: "text-brand-ink", late: "text-warning", attention: "text-destructive" };
const LINE = {
  solid: "stroke-input [stroke-width:1.25]",
  live: "stroke-brand-ink [stroke-width:2]",
  dashed: "stroke-input [stroke-width:1.25] [stroke-dasharray:3_4]",
  cut: "stroke-destructive [stroke-width:1.25] [stroke-dasharray:3_4]",
};
type LineKind = keyof typeof LINE;
const KIND: Record<FlowState, LineKind> = { live: "live", done: "solid", late: "solid", waiting: "dashed", off: "dashed", attention: "cut" };
/** Lines share their uprights, so the one that says more lies on top. */
const ORDER: LineKind[] = ["dashed", "cut", "solid", "live"];

/**
 * FlowMap: what comes in, what is done with it, what comes out. Three parts that do not look alike: sources on the page,
 * work on the one card with numbered steps, results on the page with three point squares. One line per source and per
 * result shows the way and its state: solid carries data, live carries it now, dashed waits, dashed red needs a person.
 * It is text first: the lists read the same without the lines, which are drawn from the rows' measured places, hidden
 * from screen readers and never needed to understand a row. Below a 48rem container one line runs down the left edge.
 * States of a row: idle · hover (accent fill) · focus (ring) · on the way (its lines in ink) · off the way (quiet).
 * Motion: the first row that works pulses, and one square travels when `lastEvent` changes; `still` stops both.
 */
export function FlowMap({ label, sources, work, results, headingLevel = 2, still = false }: { label: string; sources: FlowPart<FlowSource>; work: FlowPart<FlowStep>; results: FlowPart<FlowResult>; headingLevel?: 2 | 3; still?: boolean }) {
  const t = useTranslations("flow");
  const format = useFormatter();
  const map = useRef<HTMLDivElement>(null);
  const lines = useLines(map, [...sources.rows, ...work.rows, ...results.rows].map((row) => row.id).join(" "));
  // Apart, so that a pointer leaving (also by scrolling) does not take the way of the focused row off.
  const [pointed, setPointed] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);

  const names = new Map([...sources.rows, ...results.rows].map((row) => [row.id, row.name]));
  const ends = (id: string) => flowEnds(id, sources.rows).filter((end) => names.has(end));
  /** "Cytat wynika z: Strona WWW i Asystenci AI." */
  const relation = (id: string) => {
    const list = ends(id).map((end) => names.get(end)!);
    return list.length ? { key: sources.rows.some((row) => row.id === id) ? ("feeds" as const) : ("restsOn" as const), values: { name: names.get(id)!, names: format.list(list) } } : null;
  };

  const active = pointed ?? focused;
  const step = work.rows.find((row) => row.id === active);
  const way = active === null || step ? null : new Set([active, ...ends(active)]);
  // The work is on every way.
  const quiet = (id: string) => way !== null && !way.has(id) && !work.rows.some((one) => one.id === id);
  const pulsing = still ? undefined : (sources.rows.find((row) => row.state === "live") ?? work.rows.find((row) => row.state === "live"))?.id;
  const row = (id: string) => {
    const said = relation(id);
    return {
      quiet: quiet(id),
      about: said && t.markup(said.key, { ...said.values, b: (chunks) => chunks }),
      onPoint: setPointed,
      onFocused: setFocused,
    };
  };
  const said = active === null ? null : relation(active);

  return (
    <div role="group" aria-label={label} className="@container/flow grid gap-5">
      <div
        ref={map}
        className="relative grid gap-y-8 pl-6 @3xl/flow:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.1fr)] @3xl/flow:grid-rows-[auto_1fr] @3xl/flow:gap-x-14 @3xl/flow:gap-y-0 @3xl/flow:pl-0 @5xl/flow:gap-x-20"
      >
        <Part title={sources.title} note={sources.note} headingLevel={headingLevel}>
          {(id) => (
            <ul aria-labelledby={id} className="flex flex-col justify-between">
              {sources.rows.map((source) => (
                <Source key={source.id} source={source} pulsing={source.id === pulsing} {...row(source.id)} />
              ))}
            </ul>
          )}
        </Part>
        <Part title={work.title} note={work.note} headingLevel={headingLevel}>
          {(id) => (
            <ol data-flow-card aria-labelledby={id} className="surface-panel -my-2 flex flex-col justify-between py-2">
              {work.rows.map((one, i) => (
                <Step key={one.id} step={one} number={i + 1} pulsing={one.id === pulsing} {...row(one.id)} />
              ))}
            </ol>
          )}
        </Part>
        <Part title={results.title} note={results.note} headingLevel={headingLevel}>
          {(id) => (
            <ul aria-labelledby={id} className="flex flex-col justify-between">
              {results.rows.map((result, i) => (
                <Result key={result.id} result={result} ruled={i > 0 && "count" in result && "points" in results.rows[i - 1]} {...row(result.id)} />
              ))}
            </ul>
          )}
        </Part>
        {lines && <Lines lines={lines} sources={sources.rows} steps={work.rows} results={results.rows} active={active} way={way} />}
        {lines && !still && sources.rows.map((source) => <Traveller key={source.id} event={source.lastEvent} points={lines.sources[source.id]} />)}
      </div>
      {/* Screen readers get the same sentence as the description of the row. */}
      <p aria-hidden className="min-h-10 text-sm text-text-secondary [&_b]:font-medium [&_b]:text-foreground">
        {said ? t.rich(said.key, { ...said.values, b: (chunks) => <b>{chunks}</b> }) : step ? <><b>{step.name}.</b> {step.does}.</> : t("hint")}
      </p>
    </div>
  );
}

function Part({ title, note, headingLevel, children }: { title: string; note: ReactNode; headingLevel: 2 | 3; children: (titleId: string) => ReactNode }) {
  const id = useId();
  const Heading = headingLevel === 2 ? "h2" : "h3";
  return (
    <div className="grid min-w-0 grid-rows-[auto_auto] @3xl/flow:row-span-2 @3xl/flow:grid-rows-subgrid">
      <div className="pb-5 pl-2 @3xl/flow:pl-0">
        <Heading id={id} className="text-base font-medium">
          {title}
        </Heading>
        <p className="text-xs text-muted-foreground tabular-nums">{note}</p>
      </div>
      {children(id)}
    </div>
  );
}

type RowProps = { quiet: boolean; about: string | null; onPoint: (id: string | null) => void; onFocused: (id: string | null) => void };

/** The whole row opens its evidence. Its first line is 20 px high and starts 8 px from the top: the lines count on it. */
function Opener({ id, onOpen, quiet, about, onPoint, onFocused, className, children }: RowProps & Pick<Row, "id" | "onOpen"> & { className: string; children: ReactNode }) {
  const aboutId = useId();
  return (
    <>
      <button
        type="button"
        data-flow-row={id}
        aria-describedby={about ? aboutId : undefined}
        onClick={(event) => onOpen(event.currentTarget)}
        onPointerEnter={(event) => event.pointerType === "mouse" && onPoint(id)}
        onPointerLeave={() => onPoint(null)}
        onFocus={(event) => event.currentTarget.matches(":focus-visible") && onFocused(id)}
        onBlur={() => onFocused(null)}
        className={cn("grid min-h-13 w-full content-start gap-x-2 py-2 text-left transition-[opacity,background-color] duration-(--duration-hover) hover:bg-accent focus-visible:-outline-offset-2", quiet && "opacity-50", className)}
      >
        {children}
      </button>
      {about && (
        <span id={aboutId} hidden>
          {about}
        </span>
      )}
    </>
  );
}

const nameClass = "text-sm font-medium break-words";
const factClass = "text-right text-xs/5 text-text-secondary tabular-nums";
const lineClass = "text-xs text-text-secondary [overflow-wrap:anywhere]";

/** The fact after the word of the state, which is seen only when there is no fact. */
function Fact({ state, children, className }: { state: FlowState; children?: ReactNode; className?: string }) {
  const t = useTranslations("flow");
  return (
    <span className={cn(factClass, FACT[state], className)}>
      <span className={cn(children !== undefined && "sr-only")}>
        {t(state)}
        {children !== undefined && ": "}
      </span>
      {children}
    </span>
  );
}

function Source({ source, pulsing, ...row }: RowProps & { source: FlowSource; pulsing: boolean }) {
  const t = useTranslations("flow");
  const { state } = source;
  return (
    <li className="relative">
      <Opener id={source.id} onOpen={source.onOpen} {...row} className="grid-cols-[minmax(0,1fr)_auto] pl-2 @3xl/flow:grid-cols-[minmax(0,1fr)_auto_0.375rem]">
        <span className={nameClass}>{source.name}</span>
        <Fact state={state}>{source.fact}</Fact>
        {/* Below 48rem the mark stands on the line at the left edge; the ring of paper keeps the two apart. */}
        <span aria-hidden className={cn("absolute top-[0.9375rem] -left-[1.3125rem] z-1 size-1.5 outline-2 outline-background @3xl/flow:static @3xl/flow:mt-[0.4375rem] @3xl/flow:outline-0", MARK[state], pulsing && "animate-live")} />
        <span className={cn(lineClass, "col-span-2", FACT[state === "live" ? "done" : state])}>
          {state === "late" && `${t("late")}: `}
          {source.note ?? source.gives}
        </span>
      </Opener>
      {source.action && <div className="pb-2 pl-2">{source.action}</div>}
    </li>
  );
}

function Step({ step, number, pulsing, ...row }: RowProps & { step: FlowStep; number: number; pulsing: boolean }) {
  const { state } = step;
  return (
    <li>
      <Opener id={step.id} onOpen={step.onOpen} {...row} className="grid-cols-[1.5rem_minmax(0,1fr)_auto] pr-4 pl-3">
        <span
          aria-hidden
          data-flow-number
          className={cn(
            "grid size-5 place-items-center text-xs/none tabular-nums",
            state === "live" ? "bg-brand-ink text-background" : state === "done" ? "bg-foreground text-background" : "bg-card text-text-secondary shadow-[inset_0_0_0_1px_var(--input)]",
            pulsing && "animate-live",
          )}
        >
          {number}
        </span>
        <span className={nameClass}>{step.name}</span>
        <Fact state={state}>{step.fact}</Fact>
        <span className={cn(lineClass, "col-span-2 col-start-2")}>{step.does}</span>
      </Opener>
    </li>
  );
}

function Result({ result, ruled, ...row }: RowProps & { result: FlowResult; ruled: boolean }) {
  const t = useTranslations("flow");
  const points = "points" in result ? result.points : undefined;
  return (
    <li className={cn(ruled && "mt-1 border-t border-border pt-1")}>
      <Opener id={result.id} onOpen={result.onOpen} {...row} className="grid-cols-[minmax(0,1fr)_auto] pr-2 pl-2 @3xl/flow:pl-3">
        <span className={nameClass}>{result.name}</span>
        <span className="flex items-center justify-end gap-2 text-sm font-medium tabular-nums">
          {"count" in result && result.count}
          {points !== undefined && (
            <span aria-hidden className="flex gap-0.5">
              {[1, 2, 3].map((n) => (
                <span key={n} className={cn("size-2", (points ?? 0) >= n ? (points === 3 ? "bg-success" : "bg-foreground") : "shadow-[inset_0_0_0_1px_var(--input)]")} />
              ))}
            </span>
          )}
          {typeof points === "number" && t("points", { points })}
        </span>
        <span className={cn(lineClass, "col-span-2")}>{result.asks}</span>
        <span className={cn(lineClass, "col-span-2", typeof points === "number" && points < 3 && "text-foreground")}>{result.note}</span>
      </Opener>
    </li>
  );
}

/** Measured in the browser and again whenever a row or the map changes its size; null before that. */
function useLines(map: React.RefObject<HTMLDivElement | null>, ids: string) {
  const [lines, setLines] = useState<FlowLines | null>(null);
  useEffect(() => {
    const root = map.current;
    if (!root) return;
    const rows = [...root.querySelectorAll<HTMLElement>("[data-flow-row]")];
    const measure = () => {
      const origin = root.getBoundingClientRect();
      const box = (element: Element) => {
        const { left, right, top, bottom } = element.getBoundingClientRect();
        return { left: left - origin.left, right: right - origin.left, top: top - origin.top, bottom: bottom - origin.top };
      };
      const card = root.querySelector("[data-flow-card]")!;
      const [sources, results] = [Node.DOCUMENT_POSITION_PRECEDING, Node.DOCUMENT_POSITION_FOLLOWING].map((side) =>
        rows.filter((row) => !card.contains(row) && card.compareDocumentPosition(row) & side).map((row) => ({ id: row.dataset.flowRow!, ...box(row), y: box(row).top + 18 })),
      );
      const steps = [...card.querySelectorAll("[data-flow-number]")].map((number) => ({ box: box(number), y: box(number).top + 10 }));
      setLines(flowLines({ wide: card.parentElement!.offsetTop === 0, card: box(card), sources, steps, results }));
    };
    // It also reports once at the start.
    const observer = new ResizeObserver(measure);
    for (const element of [root, ...rows]) observer.observe(element);
    return () => observer.disconnect();
  }, [map, ids]);
  return lines;
}

const px = (value: number) => Math.round(value) + 0.5;
const path = (points: Point[]) => `M${points.map(([x, y]) => `${px(x)} ${px(y)}`).join("L")}`;
/** An arrowhead that ends in the last point of a line. */
const tip = ([x, y]: Point, down = false) => (down ? `M${px(x) - 4.5} ${px(y) - 7}h9l-4.5 7z` : `M${px(x) - 7} ${px(y) - 4.5}v9l7 -4.5z`);

function Lines({ lines, sources, steps, results, active, way }: { lines: FlowLines; sources: FlowSource[]; steps: FlowStep[]; results: FlowResult[]; active: string | null; way: Set<string> | null }) {
  const on = (id: string) => active !== null && (way === null || way.has(id));
  const all = [
    ...sources.map(({ id, state }) => ({ id, points: lines.sources[id], kind: KIND[state], on: on(id), head: false, down: false })),
    ...results.map((result) => ({ id: result.id, points: lines.results[result.id], kind: ("points" in result ? result.points : result.count) === null ? ("dashed" as const) : ("solid" as const), on: on(result.id), head: true, down: false })),
    ...steps.slice(1).map(({ id, state }, i) => ({ id, points: lines.steps[i], kind: state === "done" ? ("solid" as const) : state === "live" ? ("live" as const) : ("dashed" as const), on: active !== null, head: true, down: true })),
  ]
    .filter((line) => line.points)
    .sort((a, b) => Number(a.on) - Number(b.on) || ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  const entry = all.find((line) => !line.head)?.points.at(-1);
  const move = "transition-[stroke,fill,opacity] duration-(--duration-hover)";
  const head = (key: string, d: string, live: boolean, marked: boolean) => (
    <path key={key} d={d} className={cn(move, marked ? "fill-foreground" : live ? "fill-brand-ink" : "fill-input", active !== null && !marked && "opacity-35")} />
  );
  return (
    <svg aria-hidden className="pointer-events-none absolute inset-0 size-full overflow-visible">
      {all.map((line) => (
        <path key={line.id} data-kind={line.kind} d={path(line.points)} fill="none" className={cn(move, LINE[line.kind], line.on && "stroke-foreground [stroke-width:2]", active !== null && !line.on && "opacity-35")} />
      ))}
      {all.filter((line) => line.head).map((line) => head(`${line.id}-head`, tip(line.points.at(-1)!, line.down), line.kind === "live", line.on))}
      {entry && head("entry", tip(entry), sources.some((source) => source.state === "live"), active !== null)}
    </svg>
  );
}

/** One stored event, one square, once along the line. Events within a second of each other share one. */
function Traveller({ event, points }: { event: FlowSource["lastEvent"]; points: Point[] | undefined }) {
  const square = useRef<HTMLSpanElement>(null);
  const seen = useRef(event);
  const started = useRef(-Infinity);
  useEffect(() => {
    if (seen.current === event) return;
    seen.current = event;
    const element = square.current;
    if (event === undefined || !element || !points || document.hidden || performance.now() - started.current < 1000 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    started.current = performance.now();
    // 0.9 s on --ease-in-out (DESIGN.md §9), written out: the Web Animations API takes no variables.
    element.animate(travel(points).map((frame) => ({ ...frame, opacity: 1 })), { duration: 900, easing: "cubic-bezier(0.77, 0, 0.175, 1)" });
  }, [event, points]);
  return <span ref={square} aria-hidden className="pointer-events-none absolute -top-1 -left-1 size-2 bg-brand-ink opacity-0" />;
}
