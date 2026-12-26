import Link from "next/link";
import { Figure } from "@/components/figure";
import { RateLine } from "@/components/rate-line";
import { Badge } from "@/components/ui/badge";
import { withoutQueryValues } from "@/platform/db/client";
import { FigureLink } from "@/platform/shell/figure-sheet";
import { DAYS_NEEDED } from "../history";
import { hasNoListing, type Positions, positionsOf, type Surface } from "../view";
import { type Words, words } from "./words";

/** What differs between the results and Maps: the figure of the headline, what a phrase opens by, and the texts. */
const OF = {
  google: { figure: "phrases_first_ten", opens: "phrase", id: "", left: "positions.left.title", course: "positions.course.title" },
  maps: { figure: "maps_first_three", opens: "maps", id: "maps-", left: "positions.maps.left", course: "positions.maps.course" },
} as const;

const link = "inline-flex min-h-6 items-center underline underline-offset-4";

/** What the count is held against, in words. Null: point zero is not measured, or nothing can be counted yet. */
export function referenceText({ headline: { before, of } }: Positions, { t }: Words) {
  if (!before) return null;
  const said = t(before.first === of ? "positions.headline.first" : "positions.headline.zero", { hits: before.hits, of });
  return before.first > 0 && before.first < of ? `${said} ${t("positions.headline.someFirst", { count: before.first })}` : said;
}
/** Every phrase that is not in the count, with its reason. */
export const leftOut = ({ headline: { few, moved, later } }: Positions, { t }: Words) =>
  ([["few", few], ["moved", moved], ["later", later]] as const).flatMap(([key, count]) => (count ? [t(`positions.headline.${key}`, { count })] : []));

/** How many phrases of the list stand high enough, beside point zero. */
export function Headline({ siteId, now, surface = "google", words: w }: { siteId: string; now: Positions; surface?: Surface; words: Words }) {
  const { t } = w;
  const { hits, of, all, before, up, down, wavering, collected } = now.headline;
  const said = [
    now.pausedSince && t("positions.paused", { when: w.day(now.pausedSince) }),
    of ? (referenceText(now, w) ?? t("positions.headline.noZero")) : all > 0 && (collected < DAYS_NEEDED ? t("positions.collected", { count: collected, of: DAYS_NEEDED }) : !now.pausedSince && t("positions.collectingReference")),
    before && (up || down) && t("positions.headline.lasting", { up, down }),
    before && (wavering.up || wavering.down) && t("positions.headline.wavering", wavering),
    before && !(up || down || wavering.up || wavering.down) && t("positions.headline.noLasting"),
    ...leftOut(now, w),
  ].filter(Boolean).join(" ");
  return <Figure size="lg" label={t(`metrics.${OF[surface].figure}.name`)} value={of ? t("audit.of", { count: hits, all: of }) : null} note={<>{said} <FigureLink metric={OF[surface].figure} href={`/sites/${siteId}/google?figure=${OF[surface].figure}`} /></>} />;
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

/** The figure "Google" of the first screen. Nothing while no phrase is followed. */
export async function GoogleFigure({ siteId }: { siteId: string }) {
  const [w, now] = await Promise.all([words(), withoutQueryValues(positionsOf(siteId))]);
  if (!now?.phrases.length) return null;
  return (
    <div className="grid content-start gap-4" data-testid="google-figure">
      <Headline siteId={siteId} now={now} words={w} />
      <LeftFirstTen siteId={siteId} now={now} words={w} />
    </div>
  );
}

/** The figure "Maps" of the first screen. Nothing for a firm that serves no place, or while no phrase is read there. */
export async function MapsFigure({ siteId }: { siteId: string }) {
  const [w, now, isUnlisted] = await Promise.all([words(), withoutQueryValues(positionsOf(siteId, "maps")), withoutQueryValues(hasNoListing(siteId))]);
  if (!now?.phrases.length) return null;
  return (
    <div className="grid content-start gap-4" data-testid="maps-figure">
      <MapsHeadline siteId={siteId} now={now} isUnlisted={isUnlisted} words={w} />
      <LeftFirstTen siteId={siteId} now={now} surface="maps" words={w} />
    </div>
  );
}

/** The headline of Maps, and why nothing is read. Nothing is being collected while no listing is known. */
export function MapsHeadline({ siteId, now, isUnlisted, words: w }: { siteId: string; now: Positions; isUnlisted: boolean; words: Words }) {
  const { t } = w;
  const why = <>{t("positions.maps.noListing")} <Link href={`/sites/${siteId}/settings/facts`} className={link}>{t("tasks.toFacts")}</Link></>;
  if (isUnlisted && !now.phrases.some(({ last }) => last)) return <div data-testid="no-listing"><Figure size="lg" label={t("metrics.maps_first_three.name")} value={null} note={<>{now.pausedSince && `${t("positions.paused", { when: w.day(now.pausedSince) })} `}{why}</>} /></div>;
  return (
    <div className="grid gap-4">
      <Headline siteId={siteId} now={now} surface="maps" words={w} />
      {isUnlisted && <p className="max-w-2xl text-sm" data-testid="no-listing">{why}</p>}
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
      <div>
        <h3 className="text-sm font-medium">{t(OF[surface].course)}</h3>
        <p className="text-xs text-muted-foreground">{t("positions.course.about")}</p>
      </div>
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
