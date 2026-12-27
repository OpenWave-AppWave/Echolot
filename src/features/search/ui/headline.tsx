import Link from "next/link";
import { cache } from "react";
import { Figure } from "@/components/figure";
import { dayIn } from "@/lib/days";
import { withoutQueryValues } from "@/platform/db/client";
import { comparedRuns } from "@/platform/db/measured-runs";
import { asUnit, Change, NumberLink, NumberRow } from "@/platform/shell/calm";
import { DAYS_NEEDED, movedOf } from "../history";
import { hasNoListing, type Positions, positionsOf, type Surface } from "../view";
import { type Words, words } from "./words";

/** What differs between the results and Maps: the figure of the count, and the texts. */
export const OF = {
  google: { figure: "phrases_first_ten", conclusion: "positions.firstTen", label: "positions.inTen", position: "phrase_position", read: "phrases_read", course: "positions.course.title", about: "positions.about" },
  maps: { figure: "maps_first_three", conclusion: "positions.firstThree", label: "positions.inThree", position: "maps_position", read: "maps_read", course: "positions.maps.course", about: "positions.maps.about" },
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

/** Every phrase that is in none of the figures: it moved and does not hold one range yet, or it is not counted. */
export const apart = (now: Positions, w: Words) => {
  const { before, wavering } = now.headline;
  return [...(before && (wavering.up || wavering.down) ? [w.t("positions.headline.wavering", wavering)] : []), ...leftOut(now, w)];
};
/** What the sheet of the count says beside it: the changes that last, those that do not yet, and what is not in it. */
export function beside(now: Positions, w: Words) {
  const { before, up, down, wavering } = now.headline;
  const lasting = before && (up || down ? w.t("positions.headline.lasting", { up, down }) : !(wavering.up || wavering.down) && w.t("positions.headline.noLasting"));
  return [lasting, ...apart(now, w)].filter(Boolean).join(" ") || undefined;
}
export const pausedText = ({ pausedSince }: Positions, { t, day }: Words) => pausedSince && t("positions.headline.off", { when: day(pausedSince) });

/** The count as it stood at the measurement before the newest one. Null: that was point zero, or nothing was read by then. */
async function previousOf(siteId: string, { course, zone }: Positions) {
  const previous = (await withoutQueryValues(comparedRuns(siteId)))?.previous;
  if (!previous) return null;
  const day = dayIn(previous.at, zone);
  return course.findLast((one) => one.day <= day && one.isRead && one.of > 0) ?? null;
}

/** Read once per request: the figure, its row and the line about freshness speak of the same places. */
export const placesNow = cache((siteId: string, surface: Surface) => withoutQueryValues(positionsOf(siteId, surface)));
export const newestOf = ({ phrases }: Positions) => phrases.flatMap(({ last }) => last?.day ?? []).sort().at(-1) ?? null;
/** The count against its reference. Null: there is none, or nothing was read since then, so that "no change" would only say that a day is like itself. */
export function changeOf(now: Positions) {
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

/** The word under the count against its reference. */
export function CountChange({ now, words: { t } }: { now: Positions; words: Words }) {
  const moved = changeOf(now);
  return moved && <Change side={moved.side} said={moved.side ? `${t("compared.said", { word: t(`compared.${moved.side}`), thenHits: moved.then.hits, thenOf: moved.then.of, hits: moved.now.hits, of: moved.now.of })}${now.headline.before?.first ? "" : ` ${t("compared.zero")}`}` : undefined} />;
}

/** The large figure "Google" of the overview, with one word against its reference. Nothing while no phrase is followed. */
export async function GoogleFigure({ siteId }: { siteId: string }) {
  const [w, now] = await Promise.all([words(), placesNow(siteId, "google")]);
  if (!now?.phrases.length) return null;
  const { t } = w;
  const { hits, of } = now.headline;
  const label = t("overview.firstTen");
  const link = { label, metric: OF.google.figure, href: sheetOf(siteId, "google") };
  return (
    <Figure
      size="lg"
      label={label}
      value={of ? <NumberLink {...link} value={t("audit.of", { count: hits, all: of })}>{t.rich("overview.large.of", { hits, of, unit: asUnit })}</NumberLink> : <NumberLink {...link} value={t("audit.noData")}><span className="text-muted-foreground">—</span></NumberLink>}
      note={of ? <CountChange now={now} words={w} /> : missingText(now, w)}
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
