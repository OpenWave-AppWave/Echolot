import Link from "next/link";
import { Figure } from "@/components/figure";
import { RateLine } from "@/components/rate-line";
import { Badge } from "@/components/ui/badge";
import { withoutQueryValues } from "@/platform/db/client";
import { FigureLink } from "@/platform/shell/figure-sheet";
import { DAYS_NEEDED } from "../history";
import { type Positions, positionsOf } from "../view";
import { type Words, words } from "./words";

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

/** How many phrases of the list stand in the first ten, beside point zero. */
export function Headline({ siteId, now, words: w }: { siteId: string; now: Positions; words: Words }) {
  const { t } = w;
  const { hits, of, all, before, up, down, wavering, collected } = now.headline;
  const said = [
    of ? (referenceText(now, w) ?? t("positions.headline.noZero")) : all > 0 && (collected < DAYS_NEEDED ? t("positions.collected", { count: collected, of: DAYS_NEEDED }) : t("positions.collectingReference")),
    before && (up || down) && t("positions.headline.lasting", { up, down }),
    before && (wavering.up || wavering.down) && t("positions.headline.wavering", wavering),
    before && !(up || down || wavering.up || wavering.down) && t("positions.headline.noLasting"),
    ...leftOut(now, w),
  ].filter(Boolean).join(" ");
  return <Figure size="lg" label={t("metrics.phrases_first_ten.name")} value={of ? t("audit.of", { count: hits, all: of }) : null} note={<>{said} <FigureLink metric="phrases_first_ten" href={`/sites/${siteId}/google?figure=phrases_first_ten`} /></>} />;
}

/** Phrases of the offer that left the first ten and stayed out. */
export function LeftFirstTen({ siteId, now, words: { t, day } }: { siteId: string; now: Positions; words: Words }) {
  const gone = now.phrases.filter(({ leftOn }) => leftOn);
  if (!gone.length) return null;
  return (
    <section className="grid max-w-2xl gap-2 text-sm" data-testid="left-first-ten">
      <h3 className="font-medium">{t("positions.left.title")}</h3>
      <ul className="grid gap-1">
        {gone.map(({ id, text, leftOn }) => (
          <li key={id} className="flex flex-wrap items-center gap-x-2 [overflow-wrap:anywhere]">
            <Badge variant="danger">{t("positions.left.mark")}</Badge>
            <Link href={`/sites/${siteId}/google?phrase=${id}`} className={link}>{text}</Link>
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

const share = (hits: number, of: number) => (hits / of) * 100;

/** The headline day by day, with point zero. A day on which nothing was read is a gap. */
export function Course({ now: { course, headline, zero, changeDays, today }, words: { t, format } }: { now: Positions; words: Words }) {
  if (!course.length) return null;
  const [{ day: from }] = course;
  const changes = Map.groupBy(changeDays.filter((day) => day >= from), (day) => day);
  const { before, of } = headline;
  return (
    <section className="grid min-w-0 gap-3" data-testid="positions-course">
      <div>
        <h3 className="text-sm font-medium">{t("positions.course.title")}</h3>
        <p className="text-xs text-muted-foreground">{t("positions.course.about")}</p>
      </div>
      <RateLine
        label={t("positions.course.title")}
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
