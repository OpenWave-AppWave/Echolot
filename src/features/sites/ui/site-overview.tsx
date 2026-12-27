import { cn } from "cn";
import type { ReactNode } from "react";
import { ROUTINE } from "@/platform/runs/flow";
import { BackgroundStrip } from "./background-strip";
import { NextStep, type TaskStep } from "./next-step";
import type { EstimateOf } from "./row-action";
import { SiteFlow } from "./site-flow";
import { sitePage } from "./site-parts";

/**
 * The conclusion, the figures, and under them the questions and stages beside the next step. While something is measured,
 * or broke, the flow leads and says what happens. `panel`: the next task, or that there is none; without one the way of the
 * site goes on above. `evidence`: of the stage that is open.
 */
export async function SiteOverview({ id, task, estimate, start, conclusion, figures, result, panel, evidence }: { id: string; task: TaskStep; estimate: EstimateOf; start: ReactNode; conclusion: ReactNode; figures: ReactNode; result: ReactNode; panel: ReactNode; evidence: ReactNode }) {
  const { site, rows, words } = await sitePage(id);
  // Every visit starts a look: the strip says so, and the page stays as it was.
  const runs = rows.filter((row) => (row.kind === "step" || row.kind === "run") && !ROUTINE.includes(row.runKind));
  const underWay = runs.some((row) => "ended" in row && !row.ended);
  // A run that broke keeps its map here until somebody dealt with it.
  const broke = runs.some((row) => row.state === "attention");
  return (
    <div className="grid min-w-0 gap-10">
      {site.confirmedAt && conclusion}
      {!task && <NextStep site={site} rows={rows} words={words} start={start} />}
      {(underWay || broke) && (
        <>
          <SiteFlow id={id} estimate={estimate} />
          <BackgroundStrip id={id} />
        </>
      )}
      {site.confirmedAt && (
        <>
          {/* Neither takes room while it has nothing to show. */}
          <div className="hidden min-w-0 gap-2 has-[[role=group]]:grid">{figures}</div>
          <div className="hidden min-w-0 gap-10 has-[section]:grid @3xl/main:grid-cols-6 @3xl/main:gap-x-8">
            {/* First to read and, on a narrow screen, first to see. */}
            {task && <div className="min-w-0 @3xl/main:col-span-2 @3xl/main:col-start-5">{panel}</div>}
            <div className={cn("grid min-w-0 content-start gap-10 empty:hidden @3xl/main:row-start-1", task ? "@3xl/main:col-span-4 @3xl/main:col-start-1" : "@3xl/main:col-span-6")}>{result}</div>
          </div>
          {!underWay && <div id="evidence" tabIndex={-1} className="min-w-0 scroll-mt-4 outline-none empty:hidden">{evidence}</div>}
        </>
      )}
    </div>
  );
}
