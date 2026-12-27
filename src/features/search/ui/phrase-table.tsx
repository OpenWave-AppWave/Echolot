import { cn } from "cn";
import Link from "next/link";
import { DeltaChip } from "@/components/delta-chip";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { phraseOf } from "@/lib/phrases";
import { rangeOf } from "@/lib/ranges";
import { reasonText } from "@/platform/providers/reasons";
import { DAYS_NEEDED } from "../history";
import type { Clicks, Followed } from "../view";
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

/** The days all the places rest on. */
export function spansText(phrases: Followed[], { t, day }: Words) {
  const spans = phrases.flatMap(({ span }) => span ?? []);
  return spans.length ? `${t("positions.span", { from: day(spans.map(({ from }) => from).sort()[0]), to: day(spans.map(({ to }) => to).sort().at(-1)!) })}.` : null;
}

/** What needs a look stands first: out of the first ten, then lower, then higher, then unchanged, then what has no place yet. */
export function byNeed(phrases: Followed[]) {
  const need = ({ leftOn, value, verdict }: Followed) => (leftOn ? 0 : !value ? 6 : !verdict || verdict.state === "same" ? 5 : (verdict.state === "changed" ? 1 : 2) + (verdict.side === "up" ? 2 : 0));
  return phrases.toSorted((a, b) => need(a) - need(b));
}

/** What became of a phrase, in a word. Only a lasting change has a mark. */
function Changed({ phrase: { value, baseline, verdict, leftOn }, isMixed, words: { t, short, day, place } }: { phrase: Followed; /** Others are held against point zero. */ isMixed: boolean; words: Words }) {
  const left = leftOn && t("positions.left.since", { when: day(leftOn) });
  const moving = verdict?.state === "moving" && value && baseline ? t(`positions.change.moving.${baseline.kind}.${verdict.side}`) : null;
  const lasting = verdict?.state === "changed" && value && baseline ? { side: verdict.side, from: baseline.place, to: value } : null;
  return (
    <span className="grid justify-items-start gap-0.5 text-xs text-muted-foreground">
      {lasting ? (
        <>
          <DeltaChip direction={lasting.side} verdict={lasting.side === "up" ? "better" : "worse"} text={t(`compared.${lasting.side === "up" ? "better" : "worse"}`)} sentence={t(`positions.change.sentence.${lasting.side}`, { from: place(lasting.from), to: place(lasting.to) })} />
          <span aria-hidden>{short(lasting.from)} → {short(lasting.to)}</span>
          {left && <span>{t("positions.left.mark")} {left}</span>}
        </>
      ) : left ? <><Badge variant="danger">{t("positions.left.mark")}</Badge><span>{left}</span></> : <span className="text-sm">{moving ?? t(!value ? "audit.noData" : verdict ? "positions.change.same" : "positions.noReference")}</span>}
      {isMixed && baseline?.kind === "first" && (!moving || left) && <span>{t("positions.against.row")}</span>}
    </span>
  );
}

/** Each phrase on a line: its place, what became of it, and what Search Console counted for it. The rest is in the sheet of the phrase. `all`: also those that a filter leaves out. */
export function PhraseTable({ label, id, phrases, all, clicks, href, words: w }: { label: string; /** What a phrase opens by. */ id: "phrase" | "maps"; phrases: Followed[]; all: Followed[]; clicks: Clicks; href: (id: string) => string; words: Words }) {
  const { t, day, place } = w;
  const counts = clicks ? (["impressions", "clicks"] as const) : [];
  // Before there is anything to compare with, a column would say so in each line.
  const hasChange = all.some(({ verdict, leftOn }) => verdict || leftOn);
  const isMixed = all.some(({ baseline }) => baseline?.kind === "zero");
  const column = "hidden text-right @2xl:table-cell";
  return (
    <Table aria-label={label}>
      <TableHeader>
        <TableRow>
          <TableHead scope="col" className="w-2/5">{t("positions.phrase")}</TableHead>
          <TableHead scope="col" className="whitespace-normal">{t(id === "maps" ? "positions.maps.place" : "positions.place")}</TableHead>
          {hasChange && <TableHead scope="col">{t("positions.changed")}</TableHead>}
          {counts.map((key) => <TableHead key={key} scope="col" className={column}>{t(`metrics.phrase_${key}.name`)}</TableHead>)}
        </TableRow>
      </TableHeader>
      <TableBody>
        {phrases.map((one) => (
          <TableRow key={one.id}>
            <TableHead scope="row" className="h-auto min-w-28 py-2 align-top text-sm font-normal whitespace-normal text-foreground [overflow-wrap:anywhere]">
              <Link id={`read-${id}-${one.id}`} href={href(one.id)} scroll={false} className="inline-block min-h-6 font-medium underline-offset-4 hover:underline focus-visible:underline">{one.text}</Link>
              <span className="block text-xs text-muted-foreground">{[id === "phrase" && t(`positions.purposes.${one.purpose}`), one.city ?? t("positions.country")].filter(Boolean).join(" · ")}</span>
            </TableHead>
            <TableCell className="py-2 align-top whitespace-normal">
              {one.value ? place(one.value) : t(one.last || one.gap ? "positions.days" : "positions.notYet", { count: one.collected, of: DAYS_NEEDED })}
              <span className="grid gap-0.5 text-xs text-muted-foreground">
                {/* Before there are days enough, the newest reading is all that is known. */}
                {!one.value && one.last && <span>{lastText(one, w)}</span>}
                {one.gap && <span>{t("positions.noReading", { when: day(one.gap.day) })}</span>}
                {one.rivals && <span>{t("positions.rivals.short")}</span>}
              </span>
            </TableCell>
            {hasChange && <TableCell className="py-2 align-top whitespace-normal"><Changed phrase={one} isMixed={isMixed} words={w} /></TableCell>}
            {counts.map((key) => <TableCell key={key} className={cn(column, "py-2 align-top", !clicks?.sums.has(phraseOf(one.text)) && "text-muted-foreground")}>{countOf(one, clicks, key, w)}</TableCell>)}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** A query that Search Console does not name is no data: it leaves out rare ones. */
export function countOf({ text }: Pick<Followed, "text">, clicks: Clicks, key: "impressions" | "clicks", { t, format }: Words): string {
  const found = clicks?.sums.get(phraseOf(text));
  return found ? format.number(found[key]) : t("audit.noData");
}
