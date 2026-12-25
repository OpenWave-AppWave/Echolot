import Link from "next/link";
import { Panel } from "@/components/panel";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { withoutQueryValues } from "@/platform/db/client";
import { DAYS_NEEDED } from "../history";
import { beforeOf, placesByTopic, positionsOf } from "../view";
import { lastText, valueText } from "./phrase-table";
import { words } from "./words";

// What the positions give to the screens of other features.

/** The part of the report of point zero: the phrases of its list by range, with the days each count rests on. */
export async function PositionsBefore({ siteId, at }: { siteId: string; at: Date }) {
  const [{ t, place }, found] = await Promise.all([words(), withoutQueryValues(beforeOf(siteId, at))]);
  if (!found) return null;
  const { ranges, known, first, all, collected } = found;
  return (
    <Panel variant="plain" title={t("positions.before.title")} description={t("metrics.phrases_by_range.what")} data-testid="report-positions">
      <div className="grid grid-cols-1 min-w-0 gap-3 text-sm">
        {known > 0 && (
          <Table aria-label={t("positions.before.title")}>
            <TableHeader>
              <TableRow>
                <TableHead scope="col" className="w-1/2">{t("positions.place")}</TableHead>
                <TableHead scope="col">{t("positions.before.phrases")}</TableHead>
                <TableHead scope="col" className="whitespace-normal">{t("positions.before.days")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(["1-3", "4-10", "11-20", "past10", "beyond"] as const).filter((range) => range !== "past10" || ranges.has(range)).map((range) => {
                const days = (ranges.get(range) ?? []).map((one) => one.days).sort((a, b) => a - b);
                return (
                  <TableRow key={range}>
                    <TableHead scope="row" className="h-auto py-2 font-normal whitespace-normal text-foreground">{place(range)}</TableHead>
                    <TableCell className="tabular-nums">{t("audit.of", { count: days.length, all: known })}</TableCell>
                    <TableCell className="tabular-nums">{!days.length ? t("audit.nothing") : days[0] === days.at(-1) ? days[0] : `${days[0]}–${days.at(-1)}`}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
        {known > first && <p>{t("positions.before.zero")}</p>}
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
  const rivals = here.filter((one) => one.rivals?.pages.some(isPage));
  return (
    <section className="grid gap-2 text-sm" data-testid="page-phrases">
      <h3 className="font-medium">{t("positions.page.title")}</h3>
      <p className="text-xs text-muted-foreground">{t("metrics.phrase_position.what")}</p>
      {!read.length ? <p className="text-text-secondary">{t(now?.phrases.length ? "positions.notYet" : "positions.empty")}</p> : !here.length ? <p>{t("positions.page.none", { count: read.length })}</p> : (
        <ul className="grid gap-2">
          {here.map((one) => (
            <li key={one.id} className="[overflow-wrap:anywhere]">
              <Link href={`/sites/${siteId}/google?phrase=${one.id}`} className="underline underline-offset-4">{one.text}</Link>: {valueText(one, w)}
              <span className="block text-xs text-muted-foreground">{lastText(one, w)}</span>
              {rivals.includes(one) && <span className="block text-xs text-muted-foreground">{t("positions.rivals.short")}</span>}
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
