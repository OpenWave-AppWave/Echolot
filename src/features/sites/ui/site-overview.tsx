import type { ReactNode } from "react";
import { ROUTINE } from "@/platform/runs/flow";
import { BackgroundStrip } from "./background-strip";
import { NextStep, type TaskStep } from "./next-step";
import type { EstimateOf } from "./row-action";
import { SiteFlow } from "./site-flow";
import { sitePage } from "./site-parts";

/** While something is measured the flow leads, and the result fills in under it. At rest the evidence of the stages follows. */
export async function SiteOverview({ id, task, estimate, start, result, evidence }: { id: string; task: TaskStep; estimate: EstimateOf; start: ReactNode; result: ReactNode; evidence: ReactNode }) {
  const { site, rows, words: { t } } = await sitePage(id);
  // Every visit starts a look: the strip says so, and the page stays as it was.
  const runs = rows.filter((row) => (row.kind === "step" || row.kind === "run") && !ROUTINE.includes(row.runKind));
  const underWay = runs.some((row) => "ended" in row && !row.ended);
  // A run that broke keeps its map here until somebody dealt with it.
  const broke = runs.some((row) => row.state === "attention");
  return (
    <div className="grid min-w-0 gap-10">
      <NextStep site={site} t={t} task={task} start={start} />
      <BackgroundStrip id={id} />
      {(underWay || broke) && <SiteFlow id={id} estimate={estimate} />}
      {site.confirmedAt && result}
      {!underWay && site.confirmedAt && evidence}
    </div>
  );
}
