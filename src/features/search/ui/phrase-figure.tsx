import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FigureSheet } from "@/platform/shell/figure-sheet";
import { DAYS_NEEDED } from "../history";
import type { PositionFigure } from "../metrics";
import type { Clicks, Followed, Positions } from "../view";
import { beside, referenceText } from "./headline";
import { lastingOf, lastingReference, lastingRows } from "./opening";
import { Change, countOf, gapText, lastText, spanText, valueText } from "./phrase-table";
import type { Words } from "./words";

/** One figure of the tab with every phrase it was counted from. */
export function PhraseFigure({ metric, now, clicks, back, words: w }: { metric: PositionFigure; now: Positions; clicks: Clicks; back: string; words: Words }) {
  const { t, day, baseline } = w;
  const { phrases, headline, today } = now;
  const isHeadline = metric === "phrases_first_ten";
  const side = metric === "phrases_lasting_up" ? "up" : metric === "phrases_lasting_down" ? "down" : null;
  const isRead = metric === "phrases_read";
  const count = metric === "phrase_impressions" ? "impressions" : metric === "phrase_clicks" ? "clicks" : null;
  const rows = side ? lastingRows(now, side) : isHeadline ? phrases.filter(({ core }) => core) : phrases;
  const read = phrases.filter(({ last }) => last?.day === today).length;
  const newest = phrases.flatMap(({ last }) => last?.day ?? []).sort().at(-1);
  const measured = count ? clicks && t("positions.clicks.period", { from: day(clicks.from), to: day(clicks.to) }) : newest ? day(newest) : null;
  const lasting = lastingOf(now);
  const value = side ? lasting && w.format.number(lasting[side]) : isHeadline ? (headline.of ? t("audit.of", { count: headline.hits, all: headline.of }) : null) : isRead ? (phrases.length ? t("positions.readToday", { count: read, all: phrases.length }) : null) : undefined;
  const cell = (one: Followed) => {
    if (count) return [countOf(one, clicks, count, w)];
    if (isRead) return one.last?.day === today ? [lastText(one, w)] : [gapText(one, w) ?? (!one.last && t("positions.notYet")), lastText(one, w)];
    if (side) return [<Change key="change" phrase={one} words={w} />, valueText(one, w), one.baseline && baseline(one.baseline)];
    return [valueText(one, w), spanText(one, w), one.baseline && baseline(one.baseline), one.isMoved && isHeadline && t("positions.moved"), lastText(one, w) ?? gapText(one, w) ?? t("positions.notYet")];
  };
  return (
    <FigureSheet metric={metric} back={back} of={t("positions.sheet.of", { count: rows.length })} value={value} note={isHeadline ? beside(now, w) : undefined} measured={measured}
      reference={side ? lastingReference(now, w) : isHeadline ? (referenceText(now, w) ?? t("positions.headline.noZero")) : metric === "phrase_position" ? t("positions.single", { days: DAYS_NEEDED }) : undefined}>
      <Table aria-label={t("figure.rows")}>
        <TableHeader>
          <TableRow>
            <TableHead scope="col" className="w-full">{t("positions.phrase")}</TableHead>
            <TableHead scope="col">{count ? t(`metrics.phrase_${count}.name`) : t("positions.place")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((one) => {
            const [first, ...rest] = cell(one).filter(Boolean);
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
