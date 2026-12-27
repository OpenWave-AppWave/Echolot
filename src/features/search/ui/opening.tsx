import Link from "next/link";
import type { ReactNode } from "react";
import { Figure, FigureRow } from "@/components/figure";
import { Panel } from "@/components/panel";
import { RateLine } from "@/components/rate-line";
import { StatusLine } from "@/components/status-line";
import { asUnit, Change, Conclusion, NumberLink, WhereFrom } from "@/platform/shell/calm";
import { FigureLink, type Metric } from "@/platform/shell/figure-sheet";
import { DAYS_NEEDED } from "../history";
import type { Followed, Positions, Surface } from "../view";
import { apart, changeOf, CountChange, leftOut, newestOf, OF, pausedText, referenceText } from "./headline";
import { spansText } from "./phrase-table";
import type { Words } from "./words";

type About = { now: Positions; surface: Surface; words: Words };

/** How many phrases last higher and lower. Null: they have no reference, or nothing was read since it. */
export const lastingOf = (now: Positions) => (changeOf(now) ? { up: now.headline.up, down: now.headline.down } : null);

/** The phrases the two are counted from, those of the one side first. */
export const lastingRows = ({ phrases }: Positions, side: "up" | "down") => {
  const isOf = ({ verdict }: Followed) => verdict?.state === "changed" && verdict.side === side;
  return phrases.filter(({ core, isMoved, value, baseline }) => core && !isMoved && value && baseline).toSorted((a, b) => Number(isOf(b)) - Number(isOf(a)));
};

/** What the two are held against. */
export function lastingReference({ headline: { before, of } }: Positions, { t }: Words) {
  if (!before) return t("positions.headline.noZero");
  return `${t(before.first < of ? "positions.against.zero" : "positions.against.first")}${before.first > 0 && before.first < of ? ` ${t("positions.headline.someFirst", { count: before.first })}` : ""}`;
}

/** How many phrases of the list stand high enough, or why that is not known. */
function saidOf(now: Positions, surface: Surface, w: Words) {
  const { hits, of, all, collected } = now.headline;
  if (of) return w.t(OF[surface].conclusion, { hits, of });
  if (!all) return leftOut(now, w).join(" ");
  // Nothing is being collected while the readings are off.
  return collected < DAYS_NEEDED ? w.t("positions.days", { count: collected, of: DAYS_NEEDED }) : (pausedText(now, w) ?? w.t("positions.collectingReference"));
}

/** What a page of places says first: one sentence, the count, the phrases that last higher and lower, and of which day that is. `instead`: the sentence when it is not about the count. `children`: what a person can do about it. */
export function Opening({ now, surface, href, instead, words: w, children }: About & { href: (metric: Metric) => string; instead?: string; children?: ReactNode }) {
  const { t, day } = w;
  const { headline: { hits, of, before }, zero } = now;
  const { figure, label } = OF[surface];
  const said = instead ?? saidOf(now, surface, w);
  const [paused, newest, lasting] = [pausedText(now, w), newestOf(now), lastingOf(now)];
  const large = (name: string, metric: Metric, value: string | null, drawn?: ReactNode) => (
    <NumberLink label={name} metric={metric} href={href(metric)} value={value ?? t("audit.noData")}>{value === null ? <span className="text-muted-foreground">—</span> : (drawn ?? value)}</NumberLink>
  );
  const why = t(!of || (before && paused) ? "audit.noData" : before ? "positions.collectingReference" : "positions.noReference");
  const fresh = newest && [
    lasting && before!.first < of ? t("overview.dataAgainst", { when: day(newest), zero: day(zero!.day) }) : t("overview.data", { when: day(newest) }),
    lasting && before!.first > 0 && t(before!.first < of ? "positions.headline.someFirst" : "positions.against.first", { count: before!.first }),
  ].filter(Boolean).join(" ");
  const shownPause = paused !== said && paused;
  return (
    <div className="grid gap-5" data-testid={`${surface === "maps" ? "maps" : "positions"}-headline`}>
      <Conclusion>{said}</Conclusion>
      <FigureRow primary className="grid-cols-2 @min-[22rem]/main:grid-cols-[repeat(3,minmax(min-content,1fr))] @md/main:grid-cols-3">
        <Figure size="lg" label={t(label)} value={large(t(label), figure, of ? t("audit.of", { count: hits, all: of }) : null, t.rich("overview.large.of", { hits, of, unit: asUnit }))} note={of ? <CountChange now={now} words={w} /> : t("audit.noData")} />
        {(["up", "down"] as const).map((side) => (
          <Figure key={side} size="lg" label={t(`positions.${side}`)} value={large(t(`positions.${side}`), `phrases_lasting_${side}`, lasting && w.format.number(lasting[side]))} note={!lasting ? why : lasting[side] > 0 && <Change side={side === "up" ? "better" : "worse"} />} />
        ))}
      </FigureRow>
      {/* Its lines are as wide as text may be. */}
      {(shownPause || fresh) && (
        <div className="max-w-[34em] text-xs text-muted-foreground" data-testid="places-fresh">
          {shownPause ? <StatusLine tone="stale" className="text-xs" items={[shownPause, fresh]} /> : <p>{fresh}</p>}
        </div>
      )}
      {children}
    </div>
  );
}

const share = (hits: number, of: number) => (hits / of) * 100;

/** The count of each day with a reading, with point zero. A reading that failed is a gap, and so is a pause longer than planned. */
export function Course({ now: { course, headline, zero, changeDays, today }, surface, words: { t, format } }: About) {
  if (!course.length) return null;
  const [{ day: from }] = course;
  const changes = Map.groupBy(changeDays.filter((day) => day >= from), (day) => day);
  const { before, of } = headline;
  return (
    <Panel variant="plain" title={t(OF[surface].course)} data-testid={`${surface === "maps" ? "maps-" : ""}positions-course`}>
      <RateLine
        label={t(OF[surface].course)}
        unit="%"
        today={today}
        emptyNote={t("audit.noData")}
        points={course.map(({ day, hits, of, isRead }) => (isRead && of ? { date: day, value: share(hits, of), text: t("positions.course.day", { share: format.number(hits / of, { style: "percent", maximumFractionDigits: 0 }), hits, of }) } : { date: day, value: null, text: t(isRead ? "positions.course.few" : "positions.course.gap") }))}
        reference={before ? { value: share(before.hits, of), label: t(before.first === of ? "positions.course.first" : "positions.course.zero", { hits: before.hits, of }) } : undefined}
        events={[...(zero && zero.day >= from ? [{ date: zero.day, label: t("positions.course.measured") }] : []), ...[...changes].map(([date, all]) => ({ date, label: t("positions.course.changes", { count: all.length }) }))]}
      />
    </Panel>
  );
}

/** What a page of places is counted from, once and closed: what is in no figure, how the places are read, and the figures of the table. `children`: what only one of the two pages has. */
export function PlacesFrom({ now, surface, href, figures = [], words: w, children }: About & { href: (metric: Metric) => string; /** Those of the table beside the place. */ figures?: Metric[]; children?: ReactNode }) {
  const { t, day } = w;
  const { phrases, headline, today, pausedSince, course } = now;
  const { read, position, about } = OF[surface];
  return (
    <WhereFrom>
      {headline.of > 0 && <p>{[referenceText(now, w) ?? t("positions.headline.noZero"), ...apart(now, w)].join(" ")}</p>}
      <p data-testid={surface === "maps" ? "maps-read" : "phrases-read"}>{t("positions.readToday", { count: phrases.filter(({ last }) => last?.day === today).length, all: phrases.length })} <FigureLink metric={read} href={href(read)} /></p>
      <p>{[spansText(phrases, w), t("positions.single", { days: DAYS_NEEDED })].filter(Boolean).join(" ")} <FigureLink metric={position} href={href(position)} /></p>
      <p>{pausedSince ? t("positions.paused", { when: day(pausedSince) }) : t(about)}</p>
      {course.length > 0 && <p>{t("positions.course.about")}</p>}
      {figures.map((metric) => <p key={metric}>{t(`metrics.${metric}.name`)}. <FigureLink metric={metric} href={href(metric)} /></p>)}
      {children}
    </WhereFrom>
  );
}

export const TextLink = ({ href, children }: { href: string; children: ReactNode }) => <Link href={href} className="inline-flex min-h-6 items-center underline underline-offset-4">{children}</Link>;
