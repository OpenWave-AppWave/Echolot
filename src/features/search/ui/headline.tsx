import Link from "next/link";
import { cache, type ReactNode } from "react";
import { Figure } from "@/components/figure";
import { RateLine } from "@/components/rate-line";
import { Badge } from "@/components/ui/badge";
import { dayIn } from "@/lib/days";
import { withoutQueryValues } from "@/platform/db/client";
import { comparedRuns } from "@/platform/db/measured-runs";
import { asUnit, Change, NumberLink, NumberRow } from "@/platform/shell/calm";
import { FigureLink } from "@/platform/shell/figure-sheet";
import { DAYS_NEEDED, movedOf } from "../history";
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

/** Read once per request: the figure, its row and the line about freshness speak of the same places. */
const placesNow = cache((siteId: string, surface: Surface) => withoutQueryValues(positionsOf(siteId, surface)));
const newestOf = ({ phrases }: Positions) => phrases.flatMap(({ last }) => last?.day ?? []).sort().at(-1) ?? null;
/** The count against its reference. Null: there is none, or nothing was read since then, so that "no change" would only say that a day is like itself. */
function changeOf(now: Positions) {
  const { headline, phrases, zero } = now;
  const isLater = phrases.some(({ core, isMoved, baseline, last }) => core && !isMoved && baseline && last && last.day > (baseline.kind === "zero" ? zero!.day : baseline.to));
  return headline.of && isLater ? movedOf(headline) : null;
}
/** What the overview says in a line when the count got worse. */
const worseOf = (now: Positions, name: string, { t }: Words) => {
  const moved = changeOf(now);
  return moved?.side === "worse" ? { name, then: moved.then, now: moved.now, isPrevious: false, reason: t("compared.reasonUnknown") } : null;
};
/** Why nothing can be counted. */
const missingText = (now: Positions, w: Words) => pausedText(now, w) || (!now.headline.all ? leftOut(now, w).join(" ") : now.headline.collected < DAYS_NEEDED ? w.t("positions.collected", { count: now.headline.collected, of: DAYS_NEEDED }) : w.t("positions.collectingReference"));
const sheetOf = (siteId: string, surface: Surface) => `/sites/${siteId}/google?figure=${OF[surface].figure}`;

/** The large figure "Google" of the overview, with one word against its reference. Nothing while no phrase is followed. */
export async function GoogleFigure({ siteId }: { siteId: string }) {
  const [w, now] = await Promise.all([words(), placesNow(siteId, "google")]);
  if (!now?.phrases.length) return null;
  const { t } = w;
  const { hits, of } = now.headline;
  const moved = changeOf(now);
  const label = t("overview.firstTen");
  const link = { label, metric: OF.google.figure, href: sheetOf(siteId, "google") };
  return (
    <Figure
      size="lg"
      label={label}
      value={of ? <NumberLink {...link} value={t("audit.of", { count: hits, all: of })}>{t.rich("overview.large.of", { hits, of, unit: asUnit })}</NumberLink> : <NumberLink {...link} value={t("audit.noData")}><span className="text-muted-foreground">—</span></NumberLink>}
      note={of ? moved && <Change side={moved.side} said={moved.side ? `${t("compared.said", { word: t(`compared.${moved.side}`), thenHits: moved.then.hits, thenOf: moved.then.of, hits: moved.now.hits, of: moved.now.of })}${now.headline.before?.first ? "" : ` ${t("compared.zero")}`}` : undefined} /> : missingText(now, w)}
    />
  );
}

/** What the overview says once about the places in Google. Null: no phrase is followed. `first`: how many of `of` phrases are held against first readings of their own and not against point zero; null when nothing is compared. `fell`: phrases that fell for good while the count itself did not get worse. */
export async function googleAbout(siteId: string) {
  const [w, now] = await Promise.all([words(), placesNow(siteId, "google")]);
  if (!now?.phrases.length) return null;
  const { of, before, up, down } = now.headline;
  const moved = changeOf(now);
  return {
    day: newestOf(now),
    first: moved && before ? before.first : null,
    of,
    /** Said beside a number; without one it is the reason that there is none. */
    paused: of ? pausedText(now, w) : null,
    worse: worseOf(now, w.t("overview.firstTen"), w),
    fell: moved && moved.side !== "worse" && down ? { up, down } : null,
  };
}
/** The count of Maps when it got worse; it is no large figure, and worse is said on the first view all the same. */
export async function mapsWorse(siteId: string) {
  const [w, now] = await Promise.all([words(), placesNow(siteId, "maps")]);
  return now?.phrases.length ? worseOf(now, w.t("metrics.maps_first_three.name"), w) : null;
}

/** The places in Google and in Maps for the table that explains the numbers. Maps have no row for a firm that serves no place, or while no phrase is read there. */
export async function PlaceRows({ siteId, isLarge, hasPrevious }: { siteId: string; hasPrevious: boolean; /** The one of Google stands above as a large number, where its link is. */ isLarge: boolean }) {
  const [w, google, maps, isUnlisted] = await Promise.all([words(), placesNow(siteId, "google"), placesNow(siteId, "maps"), withoutQueryValues(hasNoListing(siteId))]);
  const { t, day } = w;
  return ([["google", google], ["maps", maps]] as const).map(async ([surface, now]) => {
    if (!now?.phrases.length) return null;
    const { hits, of, before } = now.headline;
    const [newest, previous] = [newestOf(now), of ? await previousOf(siteId, now) : null];
    const label = t(`metrics.${OF[surface].figure}.name`);
    const said = of ? t("audit.of", { count: hits, all: of }) : t("audit.noData");
    const unlisted = surface === "maps" && isUnlisted;
    const notes = of
      ? [newest && `${day(newest)}.`, pausedText(now, w), !before && t("positions.headline.noZero"), before && before.first > 0 && before.first < of && t("positions.headline.someFirst", { count: before.first }), beside(now, w)]
      : [!(unlisted && !newest) && missingText(now, w)];
    return (
      <NumberRow
        key={surface}
        id={`${surface}-figure`}
        label={label}
        notes={
          <>
            <span className="block text-xs text-muted-foreground">{notes.filter(Boolean).join(" ")}</span>
            {unlisted && <span className="block text-xs text-muted-foreground" data-testid="no-listing">{t("positions.maps.unlisted")} <Link href={`/sites/${siteId}/facts`} className={link}>{t("tasks.toFacts")}</Link></span>}
          </>
        }
        now={isLarge && surface === "google" ? said : <NumberLink metric={OF[surface].figure} href={sheetOf(siteId, surface)} label={label} value={said} />}
        zero={!of || !before ? t("audit.noData") : before.first ? t(before.first === of ? "positions.headline.first" : "positions.headline.reference", { hits: before.hits, of }) : t("audit.of", { count: before.hits, all: of })}
        previous={previous && t("audit.of", { count: previous.hits, all: previous.of })}
        hasPrevious={hasPrevious}
      />
    );
  });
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
