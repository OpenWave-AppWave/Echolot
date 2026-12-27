import { Info } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "cn";
import { DeltaChip } from "@/components/delta-chip";
import { TableCell, TableHead, TableRow } from "@/components/ui/table";
import type { NotCompared, Side } from "@/lib/comparison";
import { Explain } from "./explain";
import type { Metric } from "./figure-sheet";

/** The one sentence that a page says first. */
export const Conclusion = ({ children }: { children: ReactNode }) => <h2 className="max-w-3xl text-2xl font-normal text-balance [overflow-wrap:anywhere]" data-testid="conclusion">{children}</h2>;

/** What a large number is counted from, in the small size: the tag `unit` of `overview.large.*`. */
export const asUnit = (words: ReactNode) => <span className="unit">{words}</span>;

/** A large number that opens what it is counted from. It is the value of a `Figure`. `label`: the name above it. `value`: the number in words. `children`: how it is drawn, when not as plain words. */
export function NumberLink({ metric, href, label, value, children = value }: { metric: Metric; href: string; label: string; value: string; children?: ReactNode }) {
  const t = useTranslations("overview");
  return (
    <Link id={`read-figure-${metric}`} href={href} scroll={false} aria-label={t("numberOf", { name: label, value })} className="inline-block min-h-6 underline-offset-4 hover:underline focus-visible:underline">
      {children}
      {/* Beside the number and not beside its name: a figure is named by its label only while that is plain text. */}
      <Info aria-hidden className="ml-1 inline size-3 align-baseline text-muted-foreground" />
    </Link>
  );
}

export type Tone = "neutral" | "success" | "danger";
/** Whether a share is good: at least half. `isBroad`: more than one question and more than one assistant answered; without that, none is no verdict. */
export function toneOf(hits: number, of: number, isBroad: boolean): Tone {
  if (!of || (!hits && !isBroad)) return "neutral";
  return hits * 2 >= of ? "success" : "danger";
}

const FILL: Record<Tone, string> = { neutral: "bg-chart-5", success: "bg-success", danger: "bg-destructive" };
/** A share as a bar under its fraction, which says the same in words. Nothing when there is no data; none at all that is bad has a mark, so that it does not look like no data. */
export function ShareBar({ value, of, tone = "neutral" }: { value: number; of: number; tone?: Tone }) {
  if (of <= 0) return null;
  return (
    <div aria-hidden className="h-2 bg-foreground/5 forced-color-adjust-none">
      <div className={cn("h-full", FILL[tone])} style={{ width: value > 0 ? `max(2px, ${Math.min(1, value / of) * 100}%)` : tone === "danger" ? "4px" : 0 }} />
    </div>
  );
}

/** One share of a list: its name, the fraction and the bar under both. `label`: the name, or the link that is the name. `note`: what the fraction leaves out. */
export function ShareRow({ label, value, of, tone, note }: { label: ReactNode; value: number; of: number; tone?: Tone; note?: ReactNode }) {
  const t = useTranslations();
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] content-start items-baseline gap-x-4 gap-y-1.5 text-sm">
      {label}
      <span className="tabular-nums">{of > 0 ? t("analysis.fraction", { hits: value, of }) : t("audit.noData")}</span>
      <div className="col-span-2"><ShareBar value={value} of={of} tone={tone} /></div>
      {note && <span className="col-span-2 text-xs text-muted-foreground">{note}</span>}
    </li>
  );
}

/** Everything that explains the numbers of a page: once, closed, at its end. */
export function WhereFrom({ children }: { children: ReactNode }) {
  const t = useTranslations("overview");
  return <Explain isWide label={t("whereFrom")}>{children}</Explain>;
}

/** The name of a box whose content has a title of its own, a size under it. */
export const PanelName = ({ children }: { children: ReactNode }) => <span className="text-sm text-text-secondary">{children}</span>;

/** One figure of the table that explains the numbers: beside each other on a wide screen, under one another with their names on a phone. `zero` and `previous`: null when there is nothing to say; `hasPrevious`: the table has that column. */
export function NumberRow({ id, label, notes, now, zero, previous, hasPrevious }: { id: string; label: string; notes: ReactNode; now: ReactNode; zero: ReactNode; previous: ReactNode; hasPrevious: boolean }) {
  const t = useTranslations("overview.table");
  const cells = [["now", now], ["zero", zero], ...(hasPrevious ? [["previous", previous] as const] : [])] as const;
  return (
    // As a grid it would lose its meaning, so every part says what it is.
    <TableRow role="row" className="grid grid-cols-[6rem_minmax(0,1fr)] gap-y-1 py-3 @xl:table-row" data-testid={id}>
      <TableHead role="rowheader" scope="row" className="col-span-2 h-auto min-w-48 py-0 align-top font-normal whitespace-normal @xl:table-cell @xl:py-2">
        <span className="block text-sm font-medium text-foreground">{label}</span>
        {notes}
      </TableHead>
      {cells.map(([key, value]) => (
        <TableCell key={key} role="cell" className={cn("col-span-2 h-auto grid-cols-subgrid items-baseline px-0 py-0 whitespace-normal @xl:table-cell @xl:px-3 @xl:py-2 @xl:align-top", value === null ? "hidden" : "grid")} data-testid={key === "zero" ? "against-zero" : undefined}>
          <span className="pl-3 text-xs text-muted-foreground @xl:hidden">{t(key)}</span>
          <span className="pr-3 @xl:pr-0">{value ?? <span className="text-muted-foreground">—</span>}</span>
        </TableCell>
      ))}
    </TableRow>
  );
}

/** The one word under a number of which more is better. `side`: null, or why two measurements are not compared, is said as such and never as "no change"; left out, there is nothing before it. `said`: the change with both numbers, for a screen reader. */
export function Change({ side, said }: { side: Side | NotCompared | null | undefined; said?: string }) {
  const t = useTranslations();
  if (side === undefined) return null;
  if (side === "better" || side === "worse") return <DeltaChip direction={side === "better" ? "up" : "down"} verdict={side} text={t(`compared.${side}`)} sentence={said ?? t(`compared.${side}`)} />;
  return <>{t(side === "same" ? "compared.same" : "overview.notCompared")}</>;
}
