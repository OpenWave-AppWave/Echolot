import type { FlowRow } from "@/platform/runs/flow";
import { flowText, siteTime, type Words } from "./flow-text";
import { sitePage } from "./site-parts";

/** The next reading the app has stored a plan for. One whose time has passed is late, not next. */
export function plannedText(rows: FlowRow[], words: Words) {
  // A submission only tells search engines about changes, and a look at the website comes every day: neither is a measurement.
  const plans = rows.filter((row) => row.kind === "plan").filter(({ runKind }) => runKind !== "submission" && runKind !== "drift");
  const next = plans.find(({ at }) => at > words.now);
  if (next) return words.t("score.nextPlanned", { what: words.t(`runs.kinds.${next.runKind}`), when: siteTime(next.at, words) });
  return plans.length ? flowText(plans[0], words) : words.t("score.nothingPlanned");
}

/** For a page with nothing else to do. */
export async function NextPlanned({ id }: { id: string }) {
  const { rows, words } = await sitePage(id);
  return <p className="text-text-secondary">{plannedText(rows, words)}</p>;
}
