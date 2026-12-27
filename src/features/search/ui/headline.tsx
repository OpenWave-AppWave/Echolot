import Link from "next/link";
import type { ReactNode } from "react";
import { DeltaChip } from "@/components/delta-chip";
import { Figure } from "@/components/figure";
import { RateLine } from "@/components/rate-line";
import { Badge } from "@/components/ui/badge";
import { dayIn } from "@/lib/days";
import { withoutQueryValues } from "@/platform/db/client";
import { comparedRuns } from "@/platform/db/measured-runs";
import { FigureLink } from "@/platform/shell/figure-sheet";
import { DAYS_NEEDED } from "../history";
import { hasNoListing, type Positions, positionsOf, type Surface } from "../view";
import { type Words, words } from "./words";

/** What differs between the results and Maps: the figure of the headline, what a phrase opens by, and the texts. */
const OF = {
  google: { figure: "phrases_first_ten", conclusion: "positions.firstTen", opens: "phrase", id: "", left: "positions.left.title", course: "positions.course.title" },
  maps: { figure: "maps_first_three", conclusion: "positions.firstThree", opens: "maps", id: "maps-", left: "positions.maps.left", course: "positions.maps.course" },
} as const;

const link = "inline-flex min-h-6 items-center underline underline-offset-4";

const zeroText = ({ headline: { before, of } }: Positions, { t }: Words) => before && t(before.first === of ? "positions.headline.first" : "positions.headline.zero", { hits: before.hits, of });
/** What the count is held against, in words. Null: point zero is not measured, or nothing can be counted yet. */
export function referenceText(now: Positions, w: Words) {
  const { headline: { before, of } } = now;
  const { t } = w;
  const said = zeroText(now, w);
  if (!before) return said;
  return before.first > 0 && before.first < of ? `${said} ${t("positions.headline.someFirst", { count: before.first })}` : said;
}
/** Every phrase that is not in the count, with its reason. */
export const leftOut = ({ headline: { few, moved, later } }: Positions, { t }: Words) =>
  ([["few", few], ["moved", moved], ["later", later]] as const).flatMap(([key, count]) => (count ? [t(`positions.headline.${key}`, { count })] : []));

/** What the sheet of the count says beside it: the changes that last, those that do not yet, and what is not in it. */
export function beside(now: Positions, w: Words) {
  const { headline: { before, up, down, wavering } } = now;
  const { t } = w;
  return [
    before && (up || down) && t("positions.headline.lasting", { up, down }),
    before && (wavering.up || wavering.down) && t("positions.headline.wavering", wavering),
    before && !(up || down || wavering.up || wavering.down) && t("positions.headline.noLasting"),
    ...leftOut(now, w),
  ].filter(Boolean).join(" ") || undefined;
}

const Conclusion = ({ children }: { children: ReactNode }) => <h2 className="text-2xl font-medium text-balance">{children}</h2>;
const pausedText = ({ pausedSince }: Positions, { t, day }: Words) => pausedSince && t("positions.headline.off", { when: day(pausedSince) });

/** How many phrases of the list stand high enough, or why that is not known, and then the figure beside point zero. */
export function Headline({ siteId, now, surface = "google", words: w }: { siteId: string; now: Positions; surface?: Surface; words: Words }) {
  const { t } = w;
  const { figure, conclusion } = OF[surface];
  const { hits, of, all, collected } = now.headline;
  const paused = pausedText(now, w);
  // Nothing is being collected while the readings are off.
  const says = of ? t(conclusion, { hits, of }) : !all ? leftOut(now, w).join(" ") : collected < DAYS_NEEDED ? t("positions.collected", { count: collected, of: DAYS_NEEDED }) : (paused ?? t("positions.collectingReference"));
  return (
    <div className="grid gap-4">
      <Conclusion>{says}</Conclusion>
      {paused && paused !== says && <p className="text-sm">{paused}</p>}
      <Figure size="lg" label={t(`metrics.${figure}.name`)} value={of ? t("audit.of", { count: hits, all: of }) : null} note={<>{of > 0 && (referenceText(now, w) ?? t("positions.headline.noZero"))} <FigureLink metric={figure} href={`/sites/${siteId}/google?figure=${figure}`} /></>} />
    </div>
  );
}

/** Phrases of the offer that left the first ten and stayed out. */
export function LeftFirstTen({ siteId, now, surface = "google", words: { t, day } }: { siteId: string; now: Positions; surface?: Surface; words: Words }) {
  const gone = now.phrases.filter(({ leftOn }) => leftOn);
  if (!gone.length) return null;
  return (
    <section className="grid max-w-2xl gap-2 text-sm" data-testid={`${OF[surface].id}left-first-ten`}>
      <h3 className="font-medium">{t(OF[surface].left)}</h3>
      <ul className="grid gap-1">
        {gone.map(({ id, text, leftOn }) => (
          <li key={id} className="flex flex-wrap items-center gap-x-2 [overflow-wrap:anywhere]">
            <Badge variant="danger">{t("positions.left.mark")}</Badge>
            <Link href={`/sites/${siteId}/google?${OF[surface].opens}=${id}`} className={link}>{text}</Link>
            <span className="text-text-secondary">{t("positions.left.since", { when: day(leftOn!) })}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The count as it stood at the measurement before the newest one. Null: that was point zero, or nothing was read by then. */
async function previousOf(siteId: string, { course, zone }: Positions) {
  const previous = (await withoutQueryValues(comparedRuns(siteId)))?.previous;
  if (!previous) return null;
  const day = dayIn(previous.at, zone);
  return course.findLast((one) => one.day <= day && one.isRead && one.of > 0) ?? null;
}

/** A figure of the first screen: the count, its day, point zero, the measurement before and the lasting changes. All the rest is in its sheet and on the page "Google". */
async function ShortFigure({ siteId, now, surface = "google", unlisted, words: w }: { siteId: string; now: Positions; surface?: Surface; /** Why Maps are not read, when they are not. */ unlisted?: ReactNode; words: Words }) {
  const { t, day } = w;
  const { figure } = OF[surface];
  const { hits, of, all, collected, before, ...changed } = now.headline;
  const newest = now.phrases.flatMap(({ last }) => last?.day ?? []).sort().at(-1);
  const missing = () => (unlisted && !newest ? null : now.pausedSince ? t("positions.headline.off", { when: day(now.pausedSince) }) : !all ? leftOut(now, w).join(" ") : collected < DAYS_NEEDED ? t("positions.collected", { count: collected, of: DAYS_NEEDED }) : t("positions.collectingReference"));
  // Part of the phrases is held against first readings of their own, so the count is not of point zero alone.
  const reference = before && before.first > 0 && before.first < of ? t("positions.headline.reference", { hits: before.hits, of }) : zeroText(now, w);
  const sides = (["up", "down"] as const).filter((side) => of && before && changed[side]);
  const previous = of ? await previousOf(siteId, now) : null;
  return (
    // The rows of FigureRow go through the wrapper, so that the numbers of all figures stand on one line.
    <div className="row-span-3 grid min-w-0 grid-rows-subgrid" data-testid={`${surface}-figure`}>
      <Figure
        size="lg"
        label={t(`metrics.${figure}.name`)}
        value={of ? t("audit.of", { count: hits, all: of }) : null}
        note={<>
          <p>{of ? `${newest ? `${day(newest)}. ` : ""}${now.pausedSince ? `${t("positions.headline.off", { when: day(now.pausedSince) })} ` : ""}${now.pausedSince && !sides.length ? "" : (reference ?? t("positions.headline.noZero"))}` : missing()}</p>
          {previous && <p>{t("compared.before", { hits: previous.hits, of: previous.of })}</p>}
          {unlisted && <p data-testid="no-listing">{unlisted}</p>}
          {sides.length > 0 && <p className="flex flex-wrap gap-1 py-1">{sides.map((side) => <DeltaChip key={side} direction={side} verdict={side === "up" ? "better" : "worse"} text={String(changed[side])} verdictText={t(`positions.change.${side}`)} sentence={t(`positions.headline.for.${side}`, { count: changed[side] })} />)}</p>}
          <FigureLink metric={figure} href={`/sites/${siteId}/google?figure=${figure}`} />
        </>}
      />
    </div>
  );
}

/** The figure "Google" of the first screen. Nothing while no phrase is followed. */
export async function GoogleFigure({ siteId }: { siteId: string }) {
  const [w, now] = await Promise.all([words(), withoutQueryValues(positionsOf(siteId))]);
  return now?.phrases.length ? <ShortFigure siteId={siteId} now={now} words={w} /> : null;
}

/** The figure "Maps" of the first screen. Nothing for a firm that serves no place, or while no phrase is read there. */
export async function MapsFigure({ siteId }: { siteId: string }) {
  const [w, now, isUnlisted] = await Promise.all([words(), withoutQueryValues(positionsOf(siteId, "maps")), withoutQueryValues(hasNoListing(siteId))]);
  if (!now?.phrases.length) return null;
  const unlisted = isUnlisted && <>{w.t("positions.maps.unlisted")} <Link href={`/sites/${siteId}/facts`} className={link}>{w.t("tasks.toFacts")}</Link></>;
  return <ShortFigure siteId={siteId} now={now} surface="maps" unlisted={unlisted} words={w} />;
}

/** The headline of Maps, and why nothing is read. Nothing is being collected while no listing is known. */
export function MapsHeadline({ siteId, now, isUnlisted, words: w }: { siteId: string; now: Positions; isUnlisted: boolean; words: Words }) {
  const { t } = w;
  const paused = pausedText(now, w);
  const facts = <>{t("positions.maps.fill")} <Link href={`/sites/${siteId}/facts`} className={link}>{t("tasks.toFacts")}</Link></>;
  if (isUnlisted && !now.phrases.some(({ last }) => last))
    return (
      <div className="grid gap-4" data-testid="no-listing">
        <Conclusion>{t("positions.maps.unlisted")}</Conclusion>
        {paused && <p className="text-sm">{paused}</p>}
        <Figure size="lg" label={t("metrics.maps_first_three.name")} value={null} note={facts} />
      </div>
    );
  return (
    <div className="grid gap-4">
      <Headline siteId={siteId} now={now} surface="maps" words={w} />
      {isUnlisted && <p className="text-sm" data-testid="no-listing">{t("positions.maps.unlisted")} {facts}</p>}
    </div>
  );
}

const share = (hits: number, of: number) => (hits / of) * 100;

/** The headline of each day with a reading, with point zero. A reading that failed is a gap, and so is a pause longer than planned. */
export function Course({ now: { course, headline, zero, changeDays, today }, surface = "google", words: { t, format } }: { now: Positions; surface?: Surface; words: Words }) {
  if (!course.length) return null;
  const [{ day: from }] = course;
  const changes = Map.groupBy(changeDays.filter((day) => day >= from), (day) => day);
  const { before, of } = headline;
  return (
    <section className="grid min-w-0 gap-3" data-testid={`${OF[surface].id}positions-course`}>
      <h3 className="text-sm font-medium">{t(OF[surface].course)}</h3>
      <RateLine
        label={t(OF[surface].course)}
        unit="%"
        today={today}
        emptyNote={t("audit.noData")}
        points={course.map(({ day, hits, of, isRead }) => (isRead && of ? { date: day, value: share(hits, of), text: t("positions.course.day", { share: format.number(hits / of, { style: "percent", maximumFractionDigits: 0 }), hits, of }) } : { date: day, value: null, text: t(isRead ? "positions.course.few" : "positions.course.gap") }))}
        reference={before ? { value: share(before.hits, of), label: t(before.first === of ? "positions.course.first" : "positions.course.zero", { hits: before.hits, of }) } : undefined}
        events={[...(zero && zero.day >= from ? [{ date: zero.day, label: t("positions.course.measured") }] : []), ...[...changes].map(([date, all]) => ({ date, label: t("positions.course.changes", { count: all.length }) }))]}
      />
    </section>
  );
}
