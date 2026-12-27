import { Facts } from "@/components/facts";
import { Panel } from "@/components/panel";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { withoutQueryValues } from "@/platform/db/client";
import { AddressSheet } from "@/platform/shell/address-sheet";
import { FigureSheet } from "@/platform/shell/figure-sheet";
import { DAYS_NEEDED, shortMaps, WITHIN_DAYS } from "../history";
import type { MapsFigure } from "../metrics";
import { aboveOnMap } from "../results";
import { type Followed, hasNoListing, type Positions } from "../view";
import { beside, placesNow, referenceText } from "./headline";
import { Course, lastingOf, lastingReference, lastingRows, Opening, PlacesFrom, TextLink } from "./opening";
import { PhraseDays } from "./phrase-sheet";
import { byNeed, Change, gapText, lastText, PhraseTable, spanText, valueText } from "./phrase-table";
import { type Words, words } from "./words";

const link = "inline-flex min-h-6 items-center underline underline-offset-4 [overflow-wrap:anywhere]";

/** Where the firm's listing stands in Google Maps. Nothing for a firm that serves no place, or while no phrase is read there. */
export async function Maps({ siteId, figure, phrase }: { siteId: string; figure?: MapsFigure; phrase?: string }) {
  const [w, now, isUnlisted] = await Promise.all([words(), placesNow(siteId, "maps"), withoutQueryValues(hasNoListing(siteId))]);
  if (!now?.phrases.length) return null;
  const { t } = w;
  const { phrases } = now;
  const here = `/sites/${siteId}/google?surface=maps`;
  const opened = phrases.find(({ id }) => id === phrase);
  const isUnread = isUnlisted && !phrases.some(({ last }) => last);
  const href = (metric: string) => `${here}&figure=${metric}`;
  return (
    <div className="grid grid-cols-1 min-w-0 gap-10" data-testid="maps">
      {/* Nothing is being collected while no listing is known. */}
      <Opening now={now} surface="maps" href={href} instead={isUnread ? t("positions.maps.unlisted") : undefined} words={w}>
        {isUnlisted && <p className="max-w-[34em] text-sm" data-testid="no-listing">{!isUnread && t("positions.maps.unlisted")} {t("positions.maps.fill")} <TextLink href={`/sites/${siteId}/facts`}>{t("tasks.toFacts")}</TextLink></p>}
      </Opening>
      <Course now={now} surface="maps" words={w} />
      <Panel variant="plain" title={<span id="maps-list" tabIndex={-1}>{t("positions.before.phrases")}</span>}>
        <PhraseTable label={t("positions.maps.title")} id="maps" phrases={byNeed(phrases)} all={phrases} clicks={null} href={(id) => `${here}&maps=${id}`} words={w} />
      </Panel>
      <PlacesFrom now={now} surface="maps" href={href} words={w}>{isUnlisted && <p>{t("positions.maps.noListing")}</p>}</PlacesFrom>
      {figure && <MapsRows metric={figure} now={now} back={here} words={w} />}
      {opened && !figure && <MapsSheet today={now.today} phrase={opened} back={here} words={w} />}
    </div>
  );
}

/** A phrase that was never asked for is not "collecting": without a listing nothing is. */
const valueOrNot = (one: Followed, w: Words) => (one.last || one.gap ? valueText(one, w) : w.t("positions.notYet"));
const shortNote = ({ days }: Followed, today: string, { t }: Words) => {
  const count = shortMaps(days, today);
  return count ? t("positions.maps.shortDays", { count, of: WITHIN_DAYS }) : null;
};
const readToday = ({ phrases, today }: Positions, { t }: Words) => t("positions.readToday", { count: phrases.filter(({ last }) => last?.day === today).length, all: phrases.length });

/** One figure of Maps with every phrase it was counted from. */
function MapsRows({ metric, now, back, words: w }: { metric: MapsFigure; now: Positions; back: string; words: Words }) {
  const { t, day, baseline } = w;
  const { phrases, headline, today } = now;
  const isHeadline = metric === "maps_first_three";
  const read = readToday(now, w);
  const side = metric === "phrases_lasting_up" ? "up" : metric === "phrases_lasting_down" ? "down" : null;
  const lasting = lastingOf(now);
  const rows = side ? lastingRows(now, side) : isHeadline ? phrases.filter(({ core }) => core) : phrases;
  const newest = phrases.flatMap(({ last }) => last?.day ?? []).sort().at(-1);
  const lines = (one: Followed) => (side ? [<Change key="change" phrase={one} words={w} />, valueText(one, w), one.baseline && baseline(one.baseline)] : metric === "maps_read" ? [one.last?.day !== today && (gapText(one, w) ?? (!one.last && t("positions.notYet"))), lastText(one, w)] : [valueOrNot(one, w), spanText(one, w), one.baseline && baseline(one.baseline), one.isMoved && isHeadline && t("positions.moved"), lastText(one, w) ?? gapText(one, w)]).filter(Boolean);
  return (
    <FigureSheet metric={metric} back={back} of={t("positions.sheet.of", { count: rows.length })} value={side ? lasting && w.format.number(lasting[side]) : isHeadline ? (headline.of ? t("audit.of", { count: headline.hits, all: headline.of }) : null) : metric === "maps_read" ? read : undefined} note={isHeadline ? beside(now, w) : undefined} measured={newest ? day(newest) : null}
      reference={side ? lastingReference(now, w) : isHeadline ? (referenceText(now, w) ?? t("positions.headline.noZero")) : metric === "maps_position" ? t("positions.single", { days: DAYS_NEEDED }) : undefined}>
      <Table aria-label={t("figure.rows")}>
        <TableHeader>
          <TableRow>
            <TableHead scope="col" className="w-full">{t("positions.phrase")}</TableHead>
            <TableHead scope="col">{t("positions.maps.place")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((one) => {
            const [first, ...rest] = lines(one);
            return (
              <TableRow key={one.id}>
                <TableHead scope="row" className="h-auto min-w-32 py-2 align-top text-sm font-normal whitespace-normal text-foreground [overflow-wrap:anywhere]">{one.text}</TableHead>
                <TableCell className="min-w-40 py-2 align-top whitespace-normal">{first}{rest.map((line, i) => <span key={i} className="block text-xs text-muted-foreground">{line}</span>)}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </FigureSheet>
  );
}

/** One phrase in Maps: where the listing stands and since when, which firms are above it, and the days it rests on. */
async function MapsSheet({ today, phrase: one, back, words: w }: { today: string; phrase: Followed; back: string; words: Words }) {
  const { t, day, baseline } = w;
  const found = await withoutQueryValues(aboveOnMap(one));
  const above = found?.above;
  const onMap = (url: string, name: string) => <a href={url} target="_blank" rel="noopener noreferrer nofollow" className={link}>{name}<span className="sr-only"> ({t("register.newTab")})</span></a>;
  return (
    <AddressSheet key={one.id} id={`maps-${one.id}`} list="maps-list" name={one.text} title={one.text} about={[t("positions.maps.title"), one.city, t("positions.phone")].join(" · ")} back={back}>
      <Facts
        items={[
          { key: "value", label: t("metrics.maps_position.name"), value: <>{valueOrNot(one, w)}<span className="block text-xs text-muted-foreground">{spanText(one, w)}</span><span className="block text-xs text-muted-foreground">{lastText(one, w)}</span><span className="block text-xs text-muted-foreground"><Change phrase={one} words={w} /></span></>, wide: true },
          { key: "baseline", label: t("figure.reference"), value: one.baseline ? baseline(one.baseline) : t("positions.reference.none"), wide: true },
          { key: "listing", label: t("positions.maps.listing"), value: one.last?.url ? onMap(one.last.url, found?.ours ?? t("positions.maps.open")) : t(one.last ? "positions.sheet.notFound" : "audit.noData"), wide: true },
        ]}
      />
      <p className="text-sm text-text-secondary">{t("positions.maps.depends")}</p>
      {one.gap && <p className="text-sm">{gapText(one, w)}</p>}
      {shortNote(one, today, w) && <p className="text-sm">{shortNote(one, today, w)}</p>}
      <section className="grid gap-2 text-sm" data-testid="maps-above">
        <h3 className="font-medium">{t(one.last?.rank ? "positions.sheet.above" : "positions.sheet.firstTen")}</h3>
        {one.last && <p className="text-xs text-muted-foreground">{t("positions.sheet.asOf", { when: day(one.last.day) })}</p>}
        {!above ? <p className="text-text-secondary">{t(one.last ? "positions.sheet.gone" : "positions.notYet")}</p> : above.length ? (
          <ol className="grid gap-1.5">
            {above.map(({ rank, title, url }) => <li key={`${rank} ${url}`} className="flex min-w-0 items-center gap-2"><span className="w-6 shrink-0 text-right text-muted-foreground tabular-nums">{rank}</span>{onMap(url, title ?? t("positions.maps.open"))}</li>)}
          </ol>
        ) : <p className="text-text-secondary">{t("positions.sheet.nobody")}</p>}
      </section>
      <PhraseDays phrase={one} today={today} words={w} />
    </AddressSheet>
  );
}
