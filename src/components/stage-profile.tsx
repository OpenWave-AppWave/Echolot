"use client";
// Synced from design-system/ by design-system/sync.mjs. Do not edit here: change the design system and sync.

import { cn } from "cn";
import { useTranslations } from "next-intl";
import { type CSSProperties, type ReactNode, useState } from "react";

export type ProfileTone = "success" | "warning" | "danger" | "neutral";
export type ProfileStep = {
  key: string;
  name: string;
  /** One line: why the verdict is what it is, or why there is none yet. */
  reason: ReactNode;
  /** The section of the page that explains the step. */
  href?: string;
} & (
  | { verdict: string; tone: ProfileTone; /** "2 of 3", drawn as as many parts of the bar. */ score?: { points: number; of: number } }
  // Nothing was read yet: an outline and the reason, never a zero.
  | { verdict: null; tone?: never; score?: never }
);

const BAR: Record<ProfileTone, string> = { success: "bg-success", warning: "bg-warning", danger: "bg-destructive", neutral: "bg-muted-foreground" };
const WORD: Record<ProfileTone, string> = { success: "text-success", warning: "text-warning", danger: "text-destructive", neutral: "text-text-secondary" };

/** Where each step stands to the place where the chain stops, and the parts of its bar: filled or not. */
export function profileRows<S extends Pick<ProfileStep, "key" | "verdict" | "score">>(steps: S[], stopsAt?: string) {
  const stop = steps.findIndex(({ key }) => key === stopsAt);
  return steps.map((step, i) => ({
    ...step,
    stops: i === stop,
    /** The chain holds up to the next step: both are judged and nothing has stopped it. Unread steps promise nothing. */
    leadsOn: i < steps.length - 1 && (stop < 0 || i < stop) && step.verdict !== null && steps[i + 1].verdict !== null,
    parts: step.verdict === null ? null : step.score ? Array.from({ length: step.score.of }, (_, at) => at < step.score!.points) : [true],
  }));
}

/**
 * StageProfile: 3 to 7 named steps that work in order, each with its verdict, and at most one place where the chain stops.
 * On a wide container the steps stand side by side under one line; below 48rem they stand under one another and the line
 * runs down the left edge. The bar of a step has as many parts as the score has points, filled in the colour of the
 * verdict; the word and "2 z 3" say the same. A rule in ink joins the steps while the chain holds; it is
 * dashed after the stop and beside a step without a verdict.
 * It is a set of verdicts, not of quantities (that is Funnel), and not the lead journey (that is StagePath), so it never
 * uses the stage ramp.
 * States of a step: verdict · no verdict yet (dashed outline and the reason) · the stop (its sentence in ink) · hover of a
 * linked step (accent fill) · focus (ring). Motion: a verdict that arrives or changes fades in once; nothing on page load.
 */
export function StageProfile({ label, steps, stopsAt, className }: { label: string; steps: ProfileStep[]; /** The key of the step where the chain stops. */ stopsAt?: string; className?: string }) {
  const rows = profileRows(steps, stopsAt);
  const hasStop = rows.some(({ stops }) => stops);
  return (
    <div className={cn("@container/profile", className)}>
      <ol
        aria-label={label}
        style={{ "--n": rows.length } as CSSProperties}
        className={cn("grid @3xl/profile:grid-cols-[repeat(var(--n),minmax(0,1fr))] @3xl/profile:gap-x-6", hasStop ? "@3xl/profile:grid-rows-[auto_auto_auto_auto_1fr]" : "@3xl/profile:grid-rows-[auto_auto_auto_1fr]")}
      >
        {rows.map((row, i) => (
          <Step key={row.key} step={row} number={i + 1} hasStop={hasStop} isLast={i === rows.length - 1} />
        ))}
      </ol>
    </div>
  );
}

function Step({ step, number, hasStop, isLast }: { step: ReturnType<typeof profileRows<ProfileStep>>[number]; number: number; hasStop: boolean; isLast: boolean }) {
  const t = useTranslations("profile");
  // What stood here when the page was opened does not move; only a later verdict fades in.
  const [first] = useState(step.verdict);
  const said = step.verdict ?? t("noVerdict");
  return (
    <li
      className={cn(
        "relative grid grid-cols-[0.25rem_minmax(0,1fr)] gap-x-4 @3xl/profile:grid-cols-1 @3xl/profile:grid-rows-subgrid @3xl/profile:gap-x-0",
        hasStop ? "@3xl/profile:row-span-5" : "@3xl/profile:row-span-4",
        !isLast && "pb-6 @3xl/profile:pb-0",
      )}
    >
      {hasStop && (
        <p className={cn("col-start-2 text-xs font-medium @3xl/profile:col-start-1 @3xl/profile:row-start-1 @3xl/profile:self-end @3xl/profile:pb-2", !step.stops && "hidden @3xl/profile:block")}>{step.stops && t("stops")}</p>
      )}
      {/* The bar: an upright on a phone, a line above the text on a wide screen. */}
      <span aria-hidden className={cn("relative col-start-1 row-start-1 row-end-6 flex w-1 flex-col gap-0.5 @3xl/profile:row-end-auto @3xl/profile:h-1 @3xl/profile:w-auto @3xl/profile:flex-row", hasStop && "@3xl/profile:row-start-2")}>
        {step.parts ? (
          step.parts.map((isFilled, at) => <span key={at} className={cn("flex-1 transition-colors duration-(--duration-expand-in)", isFilled ? BAR[step.tone!] : "shadow-[inset_0_0_0_1px_var(--input)]")} />)
        ) : (
          <span className="flex-1 border border-dashed border-input" />
        )}
        {!isLast && <span className={cn("absolute top-[calc(100%+0.25rem)] left-1/2 h-4 w-0 border-l @3xl/profile:top-1/2 @3xl/profile:left-[calc(100%+0.25rem)] @3xl/profile:h-0 @3xl/profile:w-4 @3xl/profile:border-t @3xl/profile:border-l-0", step.leadsOn ? "border-foreground" : "border-dashed border-input")} />}
      </span>
      <p className="col-start-2 text-sm font-medium @3xl/profile:col-start-1 @3xl/profile:pt-3">
        <span className="text-muted-foreground tabular-nums">{number}</span>{" "}
        {step.href ? (
          <a href={step.href} className="outline-offset-2 after:absolute after:-inset-2 after:transition-colors after:duration-(--duration-hover) hover:after:bg-foreground/5">
            {step.name}
          </a>
        ) : (
          step.name
        )}
      </p>
      <p key={said} className={cn("col-start-2 flex flex-wrap items-baseline gap-x-2 text-sm @3xl/profile:col-start-1 @3xl/profile:pt-1", said !== (first ?? t("noVerdict")) && "animate-in fade-in duration-(--duration-expand-in)")}>
        <span className={cn("font-medium", step.verdict === null ? "text-text-secondary" : WORD[step.tone])}>{said}</span>
        {step.score && <span className="text-xs text-text-secondary tabular-nums">{t("score", step.score)}</span>}
      </p>
      <p className="col-start-2 max-w-[48ch] pt-1 text-xs text-text-secondary [overflow-wrap:anywhere] @3xl/profile:col-start-1">{step.reason}</p>
    </li>
  );
}
