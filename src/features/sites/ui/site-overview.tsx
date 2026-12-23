import { EmptyState } from "@/components/empty-state";
import { BackgroundStrip } from "./background-strip";
import { SiteFlow } from "./site-flow";
import { sitePage } from "./site-parts";

/** While something is measured the flow leads; at rest it moves to its own tab and the result takes its place. */
export async function SiteOverview({ id }: { id: string }) {
  const { rows, words: { t } } = await sitePage(id);
  const underWay = rows.some((row) => (row.kind === "step" || row.kind === "run") && !row.ended);
  return (
    <div className="grid min-w-0 gap-10">
      {underWay && <SiteFlow id={id} />}
      <BackgroundStrip id={id} />
      {!underWay && <EmptyState title={t("site.noResult")} description={t("site.noResultHelp")} />}
    </div>
  );
}
