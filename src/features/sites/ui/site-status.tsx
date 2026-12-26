import Link from "next/link";
import { StatusLine } from "@/components/status-line";
import { type FlowRow, leadingRow, needsPerson } from "@/platform/runs/flow";
import { cn } from "cn";
import { hitClass } from "@/components/ui/control";
import { mapRows } from "../map";
import { flowText } from "./flow-text";
import { type EstimateOf, rowAction } from "./row-action";
import { sitePage } from "./site-parts";
import { STATUS_ID } from "./state";

/** The sentence of a site: what stands still or runs, and beside it what needs a person. The mark pulses while the worker reports. */
export async function SiteStatus({ id, estimate }: { id: string; estimate: EstimateOf }) {
  const { site, rows, words, user } = await sitePage(id);
  const { t } = words;
  const lead = leadingRow(rows);
  const needs = needsPerson(rows);
  const silent = rows.some(({ kind }) => kind === "worker");
  // What stands still because of it: the results that rest on this source.
  const held = needs && needs.kind !== "worker" ? mapRows(rows).sources.filter(({ row }) => row === needs).flatMap(({ feeds }) => feeds.map((id) => t(`runs.map.results.${id}.name`))) : [];
  const resting = !needs && !rows.some((row) => (row.kind === "run" || row.kind === "step") && !row.ended);
  const sentence = (row: FlowRow) => (row.kind === "plan" ? flowText(row, words) : t("runs.sentence", { state: t(`runs.states.${row.state}`), what: flowText(row, words) }));
  // For a screen reader without the counts: it hears that something else runs or happened, not every result.
  const heard = (row: FlowRow) => sentence(row.kind === "step" ? { ...row, total: null, state: row.state === "late" ? "live" : row.state } : row);
  const say = (row: FlowRow) => {
    const action = rowAction(row, { t, siteId: site.id, admin: user.role === "admin", estimate });
    return (
      <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className={row.state === "attention" ? "text-destructive" : undefined}>{sentence(row)}</span>
        {/* No taller than the line, so the mark stays level with the sentence; narrow, the button has a line of its own. */}
        {action && <span className="@xl/main:-my-1.5">{action}</span>}
      </span>
    );
  };
  return (
    <>
      <p role="status" className="sr-only">
        {[...new Set([lead, needs])].map((row) => row && heard(row)).filter(Boolean).join(". ") || t("runs.nothingPlanned")}
      </p>
      {/* The mark hangs in the margin; on a narrow page the margin is this padding. Focus comes here when a button did its work and is gone. */}
      <div id={STATUS_ID} tabIndex={-1} className="pl-4" data-testid="site-status">
        <StatusLine
          tone={lead?.state === "attention" ? "error" : lead?.state === "late" ? "stale" : "ok"}
          live={!silent && !user.reduceMotion}
          items={[
            lead ? say(lead) : t("runs.nothingPlanned"),
            needs && needs !== lead ? say(needs) : null,
            held.length > 0 && t("runs.holds", { results: words.format.list(held) }),
            resting && (
              <Link href={`/sites/${site.id}/data`} className={cn(hitClass, "underline underline-offset-4")}>
                {t("site.tabs.data")}
              </Link>
            ),
          ]}
        />
      </div>
    </>
  );
}
