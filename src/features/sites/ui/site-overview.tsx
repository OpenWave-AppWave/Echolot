import type { ReactNode } from "react";
import { BackgroundStrip } from "./background-strip";
import { NextStep } from "./next-step";
import { SiteFlow } from "./site-flow";
import { sitePage } from "./site-parts";

/** While something is measured the flow leads; at rest it moves to its own tab and the result takes its place. */
export async function SiteOverview({ id, result }: { id: string; result: ReactNode }) {
  const { site, rows, words: { t } } = await sitePage(id);
  // Every visit starts a look: the strip says so, and the page stays as it was.
  const runs = rows.filter((row) => (row.kind === "step" || row.kind === "run") && row.runKind !== "drift");
  const underWay = runs.some((row) => "ended" in row && !row.ended);
  // A run that broke keeps its map here until somebody dealt with it.
  const broke = runs.some((row) => row.state === "attention");
  return (
    <div className="grid min-w-0 gap-10">
      <NextStep site={site} t={t} />
      <BackgroundStrip id={id} />
      {(underWay || broke) && <SiteFlow id={id} />}
      {!underWay && site.confirmedAt && result}
    </div>
  );
}
