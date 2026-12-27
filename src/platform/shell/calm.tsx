import { Info } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "cn";
import { DeltaChip } from "@/components/delta-chip";
import type { NotCompared, Side } from "@/lib/comparison";
import { Explain } from "./explain";
import type { Metric } from "./figure-sheet";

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
/** A share as a bar under its fraction, which says the same in words. Nothing when there is no data. */
export function ShareBar({ value, of, tone = "neutral" }: { value: number; of: number; tone?: Tone }) {
  if (of <= 0) return null;
  return (
    <div aria-hidden className="h-2 bg-foreground/5 forced-color-adjust-none">
      <div className={cn("h-full", FILL[tone])} style={{ width: value > 0 ? `max(2px, ${Math.min(1, value / of) * 100}%)` : 0 }} />
    </div>
  );
}

/** Everything that explains the numbers of a page: once, closed, at its end. */
export function WhereFrom({ children }: { children: ReactNode }) {
  const t = useTranslations("overview");
  return <Explain isWide label={t("whereFrom")}>{children}</Explain>;
}

/** The one word under a number of which more is better. `side`: null, or why two measurements are not compared, is said as such and never as "no change"; left out, there is nothing before it. `said`: the change with both numbers, for a screen reader. */
export function Change({ side, said }: { side: Side | NotCompared | null | undefined; said?: string }) {
  const t = useTranslations();
  if (side === undefined) return null;
  if (side === "better" || side === "worse") return <DeltaChip direction={side === "better" ? "up" : "down"} verdict={side} text={t(`compared.${side}`)} sentence={said ?? t(`compared.${side}`)} />;
  return <>{t(side === "same" ? "compared.same" : "overview.notCompared")}</>;
}
