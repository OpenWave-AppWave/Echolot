import { cn } from "cn";
import type { RoundView } from "@/lib/comparison";
import { withoutQueryValues } from "@/platform/db/client";
import { comparedRuns } from "@/platform/db/measured-runs";
import { ShareBar } from "@/platform/shell/calm";
import { roundWords } from "./round-words";

const DAY_MS = 86_400_000;

/** Where a round is, from audit zero to its result. Each line is filled by what is done of that part. */
export async function RoundRoad({ siteId, round: { state, tasks, dueAt, isSecondWait, result }, now = new Date() }: { siteId: string; round: RoundView; now?: Date }) {
  const [{ t, short }, runs] = await Promise.all([roundWords(siteId), withoutQueryValues(comparedRuns(siteId))]);
  const closed = tasks.filter((one) => one.closed).length;
  const days = isSecondWait ? 28 : 14;
  // A round whose tasks were all dismissed waited for nothing.
  const waited = state === "judged" ? (result ? days : 0) : dueAt ? days - Math.ceil((dueAt.getTime() - now.getTime()) / DAY_MS) : 0;
  const ends = result?.at ?? dueAt;
  const passed = Math.min(days, Math.max(0, waited));
  const parts = [
    { key: "zero", value: 1, of: 1, says: runs ? short(runs.zero.at) : null, isNow: false },
    { key: "tasks", value: closed, of: tasks.length, says: t("rounds.road.count", { count: tasks.length }), isNow: state === "doing" },
    { key: "wait", value: passed, of: days, says: state === "judged" && !result ? null : state === "waiting" && dueAt ? t("rounds.waited", { days: passed, of: days }) : t("rounds.road.days", { count: days }), isNow: state === "waiting" },
    { key: "result", value: result ? 1 : 0, of: 1, says: ends ? short(ends) : state === "waiting" ? t("rounds.road.noDate") : null, isNow: state === "judged" },
  ] as const;
  return (
    <section className="grid gap-2" data-testid="round-road">
      <h2 className="sr-only">{t("rounds.road.title")}</h2>
      <ol className="grid grid-cols-4 gap-x-1">
        {parts.map(({ key, value, of, says, isNow }) => (
          <li key={key} aria-current={isNow ? "step" : undefined} className="grid min-w-0 content-start gap-0.5 text-xs">
            <div className="mb-1.5"><ShareBar value={value} of={of} /></div>
            <span className={cn("[overflow-wrap:anywhere]", isNow ? "font-medium" : "text-text-secondary")}>{t(`rounds.road.${key}`)}</span>
            {says && <span className="text-muted-foreground tabular-nums">{says}</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}
