import { EmptyState } from "@/components/empty-state";
import { BackgroundStrip } from "./background-strip";
import { NextStep } from "./next-step";
import { SiteFlow } from "./site-flow";
import { sitePage } from "./site-parts";

/** While something is measured the flow leads; at rest it moves to its own tab and the result takes its place. */
export async function SiteOverview({ id }: { id: string }) {
  const { site, rows, words: { t } } = await sitePage(id);
  const underWay = rows.some((row) => (row.kind === "step" || row.kind === "run") && !row.ended);
  // A run that broke keeps its map here until somebody dealt with it.
  const broke = rows.some((row) => (row.kind === "step" || row.kind === "run") && row.state === "attention");
  return (
    <div className="grid min-w-0 gap-10">
      <NextStep site={site} t={t} />
      <BackgroundStrip id={id} />
      {(underWay || broke) && <SiteFlow id={id} />}
      {!underWay && site.confirmedAt && <EmptyState title={t("site.noResult")} description={t("site.noResultHelp")} />}
    </div>
  );
}
