import Link from "next/link";
import { Facts } from "@/components/facts";
import { Panel } from "@/components/panel";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { withoutQueryValues } from "@/platform/db/client";
import { AddressSheet } from "@/platform/shell/address-sheet";
import { Explain } from "@/platform/shell/explain";
import { FigureLink, FigureSheet } from "@/platform/shell/figure-sheet";
import { DAYS_NEEDED, shortMaps, WITHIN_DAYS } from "../history";
import type { MapsFigure } from "../metrics";
import { aboveOnMap } from "../results";
import { type Followed, hasNoListing, type Positions, positionsOf } from "../view";
import { beside, Course, LeftFirstTen, MapsHeadline, referenceText } from "./headline";
import { PhraseDays } from "./phrase-sheet";
import { Change, gapText, lastText, spanText, valueText } from "./phrase-table";
import { type Words, words } from "./words";

const link = "inline-flex min-h-6 items-center underline underline-offset-4 [overflow-wrap:anywhere]";

/** Where the firm's listing stands in Google Maps. Nothing for a firm that serves no place, or while no phrase is read there. */
export async function Maps({ siteId, figure, phrase }: { siteId: string; figure?: MapsFigure; phrase?: string }) {
  const [w, now, isUnlisted] = await Promise.all([words(), withoutQueryValues(positionsOf(siteId, "maps")), withoutQueryValues(hasNoListing(siteId))]);
  if (!now?.phrases.length) return null;
  const { t } = w;
  const { phrases } = now;
  const here = `/sites/${siteId}/google`;
  const opened = phrases.find(({ id }) => id === phrase);
  const read = readToday(now, w);
  return (
    <Panel variant="plain" title={<span id="maps-list" tabIndex={-1}>{t("positions.maps.title")}</span>} data-testid="maps">
      <div className="grid grid-cols-1 min-w-0 gap-8">
        <div className="max-w-2xl" data-testid="maps-headline"><MapsHeadline siteId={siteId} now={now} isUnlisted={isUnlisted} words={w} /></div>
        <LeftFirstTen siteId={siteId} now={now} surface="maps" words={w} />
        <Course now={now} surface="maps" words={w} />
        <div className="grid grid-cols-1 min-w-0 gap-3">
          <p className="text-sm" data-testid="maps-read">{read} <FigureLink metric="maps_read" href={`${here}?figure=maps_read`} /></p>
          <Table aria-label={t("positions.maps.title")}>
            <TableHeader>
              <TableRow>
                <TableHead scope="col" className="w-1/2">{t("positions.phrase")}</TableHead>
                <TableHead scope="col" className="h-auto w-1/2 py-2 whitespace-normal">{t("metrics.maps_position.name")}<span className="block font-normal"><FigureLink metric="maps_position" href={`${here}?figure=maps_position`} /></span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {phrases.map((one) => (
                <TableRow key={one.id}>
                  <TableHead scope="row" className="h-auto min-w-32 py-2 align-top text-sm font-normal whitespace-normal text-foreground [overflow-wrap:anywhere]">
                    <Link id={`read-maps-${one.id}`} href={`${here}?maps=${one.id}`} scroll={false} className={link}>{one.text}</Link>
                    <span className="block text-xs text-muted-foreground">{one.city}</span>
                  </TableHead>
                  <TableCell className="py-2 align-top whitespace-normal">
                    {valueOrNot(one, w)}
                    <span className="grid justify-items-start gap-0.5 text-xs text-muted-foreground">
                      {one.span && <span>{spanText(one, w)}</span>}
                      <Change phrase={one} words={w} />
                      {one.baseline && <span>{w.baseline(one.baseline)}</span>}
                      {one.last && <span>{lastText(one, w)}</span>}
                      {one.gap && <span>{gapText(one, w)}</span>}
                      {shortNote(one, now.today, w) && <span>{shortNote(one, now.today, w)}</span>}
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <Explain label={t("positions.how")}>
          {isUnlisted && <p>{t("positions.maps.noListing")}</p>}
          <p>{now.pausedSince ? t("positions.paused", { when: w.day(now.pausedSince) }) : t("positions.maps.about")}</p>
          <p>{t("positions.single", { days: DAYS_NEEDED })}</p>
          {now.course.length > 0 && <p>{t("positions.course.about")}</p>}
        </Explain>
      </div>
      {figure && <MapsRows metric={figure} now={now} read={read} back={here} words={w} />}
      {opened && !figure && <MapsSheet today={now.today} phrase={opened} back={here} words={w} />}
    </Panel>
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
function MapsRows({ metric, now, read, back, words: w }: { metric: MapsFigure; now: Positions; read: string; back: string; words: Words }) {
  const { t, day, baseline } = w;
  const { phrases, headline, today } = now;
  const isHeadline = metric === "maps_first_three";
  const rows = isHeadline ? phrases.filter(({ core }) => core) : phrases;
  const newest = phrases.flatMap(({ last }) => last?.day ?? []).sort().at(-1);
  const lines = (one: Followed) => (metric === "maps_read" ? [one.last?.day !== today && (gapText(one, w) ?? (!one.last && t("positions.notYet"))), lastText(one, w)] : [valueOrNot(one, w), spanText(one, w), one.baseline && baseline(one.baseline), one.isMoved && isHeadline && t("positions.moved"), lastText(one, w) ?? gapText(one, w)]).filter(Boolean);
  return (
    <FigureSheet metric={metric} back={back} of={t("positions.sheet.of", { count: rows.length })} value={isHeadline ? (headline.of ? t("audit.of", { count: headline.hits, all: headline.of }) : null) : metric === "maps_read" ? read : undefined} note={isHeadline ? beside(now, w) : undefined} measured={newest ? day(newest) : null}
      reference={isHeadline ? (referenceText(now, w) ?? t("positions.headline.noZero")) : metric === "maps_position" ? t("positions.single", { days: DAYS_NEEDED }) : undefined}>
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
                <TableCell className="min-w-40 py-2 align-top whitespace-normal">{first}{rest.map((line) => <span key={`${line}`} className="block text-xs text-muted-foreground">{line}</span>)}</TableCell>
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
          { key: "value", label: t("metrics.maps_position.name"), value: <>{valueOrNot(one, w)}<span className="block text-xs text-muted-foreground">{spanText(one, w)}</span><span className="block text-xs text-muted-foreground"><Change phrase={one} words={w} /></span></>, wide: true },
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
