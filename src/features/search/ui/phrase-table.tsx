import Link from "next/link";
import { DeltaChip } from "@/components/delta-chip";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { phraseOf } from "@/lib/phrases";
import { rangeOf } from "@/lib/ranges";
import { reasonText } from "@/platform/providers/reasons";
import { FigureLink } from "@/platform/shell/figure-sheet";
import { DAYS_NEEDED } from "../history";
import type { PositionFigure } from "../metrics";
import type { Clicks, Followed } from "../view";
import { StopButton } from "./phrase-controls";
import type { Words } from "./words";

export const about = ({ origin, service }: { origin: Followed["origin"]; service: string | null }, { t }: Words) => [service, t(`positions.origins.${origin}`)].filter(Boolean).join(" · ");
export const gapText = ({ gap }: Followed, { t, day }: Words) => gap && t(gap.surface === "maps" && gap.problem === "cut_short" ? "positions.maps.shortGap" : gap.depth === null ? "positions.gap" : "positions.gapDepth", { when: day(gap.day), reason: reasonText(t, gap.problem!), depth: gap.depth ?? 0 });
/** The value of a phrase, or why it has none. */
export const valueText = ({ value, read, collected }: Followed, { t, place }: Words) => (value ? place(value) : t(read.length < DAYS_NEEDED ? "positions.collected" : "positions.few", { count: collected, of: DAYS_NEEDED }));
/** The days the value rests on. */
export const spanText = ({ span }: Followed, { t, day }: Words) => span && t("positions.span", { from: day(span.from), to: day(span.to) });
export const lastText = ({ last }: Followed, { t, day, place, reading }: Words) => last && t("positions.lastRead", { when: day(last.day), place: last.rank === null ? reading(last) : place(rangeOf(last.rank)) });

/** Whether the phrase moved for good. Only a lasting change is called higher or lower with a mark. */
export function Change({ phrase: { value, baseline, verdict }, words: { t, short, place } }: { phrase: Followed; words: Words }) {
  if (!value || !baseline || !verdict) return null;
  if (verdict.state === "same") return <span>{t("positions.change.same")}</span>;
  if (verdict.state === "moving") return <span>{t(`positions.change.moving.${baseline.kind}.${verdict.side}`)}</span>;
  return <DeltaChip direction={verdict.side} verdict={verdict.side === "up" ? "better" : "worse"} text={`${short(baseline.place)} → ${short(value)}`} verdictText={t(`positions.change.${verdict.side}`)} sentence={t(`positions.change.sentence.${verdict.side}`, { from: place(baseline.place), to: place(value) })} />;
}

const isAgainstZero = (phrases: Followed[]) => phrases.some(({ baseline }) => baseline?.kind === "zero");

/** Said once above a table for all its rows: the days the places rest on, and what a change is counted from. */
export function TableAbout({ phrases, words: { t, day } }: { phrases: Followed[]; words: Words }) {
  const spans = phrases.flatMap(({ span }) => span ?? []);
  const said = [
    spans.length > 0 && `${t("positions.span", { from: day(spans.map(({ from }) => from).sort()[0]), to: day(spans.map(({ to }) => to).sort().at(-1)!) })}.`,
    phrases.some(({ baseline }) => baseline) && t(isAgainstZero(phrases) ? "positions.against.zero" : "positions.against.first"),
  ].filter(Boolean);
  return said.length ? <p className="text-xs text-muted-foreground">{said.join(" ")}</p> : null;
}

/** Under a place in a table: whether it moved and what to watch. The rest is in the sheet of the phrase. */
export function UnderPlace({ phrase, phrases, words: w }: { phrase: Followed; /** All of the table. */ phrases: Followed[]; words: Words }) {
  const { t, day } = w;
  return (
    <span className="grid justify-items-start gap-0.5 text-xs text-muted-foreground">
      <Change phrase={phrase} words={w} />
      {/* Before there are days enough, the newest reading is all that is known. */}
      {!phrase.value && phrase.last && <span>{lastText(phrase, w)}</span>}
      {/* The line above the table speaks of point zero; this row is counted from elsewhere. */}
      {phrase.baseline?.kind === "first" && isAgainstZero(phrases) && <span>{t("positions.against.row")}</span>}
      {phrase.gap && <span>{t("positions.noReading", { when: day(phrase.gap.day) })}</span>}
      {phrase.rivals && <span>{t("positions.rivals.short")}</span>}
    </span>
  );
}

/** Each phrase with its value, what became of it since point zero, and what Search Console counted for it. */
export function PhraseTable({ siteId, phrases, clicks, href, figureHref, words: w }: { siteId: string; phrases: Followed[]; clicks: Clicks; href: (id: string) => string; figureHref: (metric: PositionFigure) => string; words: Words }) {
  const { t } = w;
  const counts = clicks ? (["impressions", "clicks"] as const) : [];
  return (
    <>
    <TableAbout phrases={phrases} words={w} />
      <Table aria-label={t("positions.title")}>
        <TableHeader>
          <TableRow>
            <TableHead scope="col" className="w-1/2">{t("positions.phrase")}</TableHead>
            <TableHead scope="col" className="h-auto w-1/2 py-2 whitespace-normal">{t("metrics.phrase_position.name")}<span className="block font-normal"><FigureLink metric="phrase_position" href={figureHref("phrase_position")} /></span></TableHead>
            {counts.map((key) => <TableHead key={key} scope="col" className="hidden h-auto min-w-32 py-2 text-right whitespace-normal @3xl:table-cell">{t(`metrics.phrase_${key}.name`)}<span className="block font-normal"><FigureLink metric={`phrase_${key}`} href={figureHref(`phrase_${key}`)} /></span></TableHead>)}
          </TableRow>
        </TableHeader>
        <TableBody>
          {phrases.map((one) => (
            <TableRow key={one.id}>
              <TableHead scope="row" className="h-auto min-w-32 py-2 align-top text-sm font-normal whitespace-normal text-foreground [overflow-wrap:anywhere]">
                <Link id={`read-phrase-${one.id}`} href={href(one.id)} scroll={false} className="inline-flex min-h-6 items-center underline underline-offset-4">{one.text}</Link>
                <span className="block text-xs text-muted-foreground">{[t(`positions.purposes.${one.purpose}`), about(one, w), one.city ?? t("positions.country")].join(" · ")}</span>
                <span className="block text-xs text-muted-foreground">{one.topic ? t("positions.topic.of", { topic: one.topic }) : t("positions.topic.none")}</span>
                {/* Under the phrase: a column of its own does not fit a phone. */}
                {one.isFixed ? <span className="block pt-1 text-xs text-muted-foreground">{t("positions.core")}</span> : <span className="-ml-3 block pt-1"><StopButton siteId={siteId} id={one.id} text={one.text} /></span>}
              </TableHead>
              <TableCell className="py-2 align-top whitespace-normal">
                {one.last || one.gap ? valueText(one, w) : t("positions.notYet")}
                <UnderPlace phrase={one} phrases={phrases} words={w} />
              </TableCell>
              {counts.map((key) => <TableCell key={key} className="hidden py-2 text-right align-top tabular-nums @3xl:table-cell">{countOf(one, clicks, key, w)}</TableCell>)}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}

/** A query that Search Console does not name is no data: it leaves out rare ones. */
export function countOf({ text }: Pick<Followed, "text">, clicks: Clicks, key: "impressions" | "clicks", { t, format }: Words): string {
  const found = clicks?.sums.get(phraseOf(text));
  return found ? format.number(found[key]) : t("audit.noData");
}
