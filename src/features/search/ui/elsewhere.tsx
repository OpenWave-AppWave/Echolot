import Link from "next/link";
import { Panel } from "@/components/panel";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { withoutQueryValues } from "@/platform/db/client";
import { DAYS_NEEDED } from "../history";
import { beforeOf, placesByTopic, positionsOf } from "../view";
import { lastText, spanText, valueText } from "./phrase-table";
import { type Words, words } from "./words";

// What the positions give to the screens of other features.

/** The part of the report of point zero: the phrases of its list by range, with the days each count rests on. */
export async function PositionsBefore({ siteId, at }: { siteId: string; at: Date }) {
  const [w, google, maps] = await Promise.all([words(), withoutQueryValues(beforeOf(siteId, at)), withoutQueryValues(beforeOf(siteId, at, "maps"))]);
  return <>{google && <Ranges found={google} words={w} />}{maps && maps.collected > 0 && <Ranges found={maps} isMaps words={w} />}</>;
}

function Ranges({ found: { ranges, known, first, all, collected }, isMaps = false, words: { t, day, place } }: { found: NonNullable<Awaited<ReturnType<typeof beforeOf>>>; isMaps?: boolean; words: Words }) {
  const title = t(isMaps ? "positions.maps.before" : "positions.before.title");
  const before = [...ranges.values()].flat().filter(({ kind }) => kind === "zero");
  const [from, to] = [before.map((one) => one.from).sort()[0], before.map((one) => one.to).sort().at(-1)];
  return (
    <Panel variant="plain" title={title} description={t(`metrics.${isMaps ? "maps" : "phrases"}_by_range.what`)} data-testid={isMaps ? "report-maps" : "report-positions"}>
      <div className="grid grid-cols-1 min-w-0 gap-3 text-sm">
        {known > 0 && (
          <Table aria-label={title}>
            <TableHeader>
              <TableRow>
                <TableHead scope="col" className="w-1/2">{t(isMaps ? "positions.maps.place" : "positions.place")}</TableHead>
                <TableHead scope="col">{t("positions.before.phrases")}</TableHead>
                <TableHead scope="col" className="whitespace-normal">{t("positions.before.days")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(["1-3", "4-10", "11-20", "past10", "beyond"] as const).filter((range) => range !== "past10" || ranges.has(range)).map((range) => {
                const days = (ranges.get(range) ?? []).map((one) => one.days).sort((a, b) => a - b);
                return (
                  <TableRow key={range}>
                    <TableHead scope="row" className="h-auto py-2 text-sm font-normal whitespace-normal text-foreground">{place(range)}</TableHead>
                    <TableCell className="tabular-nums">{t("audit.of", { count: days.length, all: known })}</TableCell>
                    <TableCell className="tabular-nums">{!days.length ? t("audit.nothing") : days[0] === days.at(-1) ? days[0] : `${days[0]}–${days.at(-1)}`}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
        {from && to && <p>{t("positions.before.zero", { from: day(from), to: day(to) })}</p>}
        {first > 0 && <p>{t("positions.before.first", { count: first })}</p>}
        {known < all && <p>{t("positions.before.missing", { count: all - known })} {!known && t("positions.collected", { count: collected, of: DAYS_NEEDED })}</p>}
      </div>
    </Panel>
  );
}

/** The part of the sheet of one page: the followed phrases for which Google shows it. */
export async function PagePhrases({ siteId, isPage }: { siteId: string; isPage: (address: string) => boolean }) {
  const [w, now] = await Promise.all([words(), withoutQueryValues(positionsOf(siteId))]);
  const { t } = w;
  const read = now?.phrases.filter(({ last }) => last) ?? [];
  const here = read.filter(({ last }) => [last!.url, ...(last!.otherUrls ?? [])].some((url) => url && isPage(url)));
  return (
    <section className="grid gap-2 text-sm" data-testid="page-phrases">
      <h3 className="font-medium">{t("positions.page.title")}</h3>
      <p className="text-xs text-muted-foreground">{t("metrics.phrase_position.what")}</p>
      {!read.length ? <p className="text-text-secondary">{t(now?.phrases.length ? "positions.notYet" : "positions.empty")}</p> : !here.length ? <p>{t("positions.page.none", { count: read.length })}</p> : (
        <ul className="grid gap-2">
          {here.map((one) => (
            <li key={one.id} className="[overflow-wrap:anywhere]">
              <Link href={`/sites/${siteId}/google?phrase=${one.id}`} className="underline underline-offset-4">{one.text}</Link>: {valueText(one, w)}
              {one.span && <span className="block text-xs text-muted-foreground">{spanText(one, w)}</span>}
              <span className="block text-xs text-muted-foreground">{lastText(one, w)}</span>
              {one.rivals?.pages.some(isPage) && <span className="block text-xs text-muted-foreground">{t("positions.rivals.short")}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** What the question map says of Google, by topic: the best range and how many phrases stand in the first ten, with the day of the newest reading. */
export async function topicPlaces(siteId: string): Promise<{ measured: string | null; topics: ReadonlyMap<string, string> }> {
  const [{ topic, day }, { newest, topics }] = await Promise.all([words(), withoutQueryValues(placesByTopic(siteId))]);
  return { measured: newest && day(newest), topics: new Map([...topics].map(([id, one]) => [id, topic(one)])) };
}
