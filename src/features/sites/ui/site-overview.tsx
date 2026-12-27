import { cn } from "cn";
import type { ReactNode } from "react";
import { ROUTINE } from "@/platform/runs/flow";
import { BackgroundStrip } from "./background-strip";
import { NextStep, type TaskStep } from "./next-step";
import type { EstimateOf } from "./row-action";
import { SiteFlow } from "./site-flow";
import { sitePage } from "./site-parts";

/**
 * The conclusion, the figures beside the next step, the pictures under them, and over the full width the stages and where
 * the numbers come from. On a narrow screen in this order, with the next step right after the figures. While something is
 * measured, or broke, the flow leads and says what happens. `panel`: the next task, or that there is none; without one the
 * way of the site goes on above. `evidence`: of the stage that is open.
 */
export async function SiteOverview({ id, task, estimate, start, conclusion, figures, panel, pictures, result, whereFrom, evidence }: { id: string; task: TaskStep; estimate: EstimateOf; start: ReactNode; conclusion: ReactNode } & Record<"figures" | "panel" | "pictures" | "result" | "whereFrom" | "evidence", ReactNode>) {
  const { site, rows, words } = await sitePage(id);
  // Every visit starts a look: the strip says so, and the page stays as it was.
  const runs = rows.filter((row) => (row.kind === "step" || row.kind === "run") && !ROUTINE.includes(row.runKind));
  const underWay = runs.some((row) => "ended" in row && !row.ended);
  // A run that broke keeps its map here until somebody dealt with it.
  const broke = runs.some((row) => row.state === "attention");
  const wide = task ? "@3xl/main:col-span-4 @3xl/main:col-start-1" : "@3xl/main:col-span-6";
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
          {/* The rows under the figures take what a long panel needs, so that nothing moves away from them. Neither part takes room while it has nothing to show. */}
          <div className="hidden min-w-0 gap-10 has-[[role=group],section]:grid @3xl/main:grid-cols-6 @3xl/main:grid-rows-[auto_1fr] @3xl/main:gap-x-8">
            <div className={cn("hidden min-w-0 content-start gap-2 has-[[role=group]]:grid", wide)}>{figures}</div>
            {task && <div className="min-w-0 @3xl/main:col-span-2 @3xl/main:col-start-5 @3xl/main:row-span-2 @3xl/main:row-start-1">{panel}</div>}
            <div className={cn("grid min-w-0 content-start gap-10 empty:hidden", wide)}>{pictures}</div>
          </div>
          <div className="grid min-w-0 gap-2 empty:hidden">{result}{whereFrom}</div>
          {!underWay && <div id="evidence" tabIndex={-1} className="min-w-0 scroll-mt-4 outline-none empty:hidden">{evidence}</div>}
        </>
      )}
    </div>
  );
}
