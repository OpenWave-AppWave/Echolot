import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { DeltaChip } from "@/components/delta-chip";
import type { Moved, Side } from "@/lib/comparison";

type Against = "zero" | "previous";

/** Better and worse look alike in size. Without a chip there is no arrow and no colour: the difference may be chance. */
function Word({ side, isUp, numbers, said, otherwise, against, isUnder }: { side: Side | null; isUp: boolean; numbers: string; said: string; otherwise: ReactNode; against: Against; isUnder?: boolean }) {
  const t = useTranslations("compared");
  return (
    <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 py-0.5 text-xs text-muted-foreground tabular-nums" data-side={side ?? "unknown"}>
      {side === "better" || side === "worse" ? (
        <>
          <DeltaChip direction={isUp ? "up" : "down"} verdict={side} text={t(side)} sentence={said} />
          <span aria-hidden>{numbers}</span>
        </>
      ) : (
        otherwise
      )}{" "}
      <span className={isUnder ? "sr-only" : undefined}>{t(against)}</span>
    </span>
  );
}

/** A figure of two measurements with its word and both numbers. Nothing when one of them has no data. `isUnder`: a heading above says already what it is held against. */
export function MovedWord({ moved: { then, now, side, isOtherList }, against, isUnder }: { moved: Moved; against: Against; isUnder?: boolean }) {
  const t = useTranslations("compared");
  if (!then.of || !now.of) return null;
  const both = { thenHits: then.hits, thenOf: then.of, hits: now.hits, of: now.of };
  const numbers = t("fromTo", both);
  return <Word {...{ side, against, numbers, isUnder }} isUp={now.hits / now.of > then.hits / then.of} said={t("said", { word: side ? t(side) : "", ...both })} otherwise={side ? t("said", { word: t("within"), ...both }) : isOtherList ? `${numbers} ${t("otherList")}` : numbers} />;
}

/** The same for points, which move only in whole steps: a difference is never chance. */
export function PointsWord({ then, now, side, against, isUnder }: { then: number | null; now: number | null; side: Side | null; against: Against; isUnder?: boolean }) {
  const t = useTranslations("compared");
  if (then === null || now === null || !side) return null;
  return <Word {...{ side, against, isUnder }} isUp={now > then} numbers={t("points", { then, now })} said={t("pointsSaid", { word: t(side), then, now })} otherwise={t("pointsSaid", { word: t("same"), then, now })} />;
}

/** The usual spread of several figures in whole points: "6", or "6–12". Null: known of none. */
export function spreadText(noises: (number | null)[]) {
  const points = noises.flatMap((one) => (one === null ? [] : Math.round(one * 100)));
  if (!points.length) return null;
  const [low, high] = [Math.min(...points), Math.max(...points)];
  return low === high ? `${low}` : `${low}–${high}`;
}
