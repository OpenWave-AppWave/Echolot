import Link from "next/link";
import type { ComponentProps } from "react";
import { EmptyState } from "@/components/empty-state";
import { buttonVariants } from "@/components/ui/button";
import { withoutQueryValues } from "@/platform/db/client";
import type { FlowRow } from "@/platform/runs/flow";
import { recentEvents } from "@/platform/runs/flow-data";
import { AT_LIMIT } from "@/platform/runs/steps";
import { mapRows } from "../map";
import { eventMark, eventText, flowText, lateTime, siteTime } from "./flow-text";
import { type Evidence, FlowView } from "./flow-view";
import { type EstimateOf, rowAction } from "./row-action";
import { sitePage } from "./site-parts";

type View = ComponentProps<typeof FlowView>;

/** Events a row opens into. */
const SHOWN = 20;

/** Where the data comes from, what is done with it and what it says, with the evidence behind every row. */
export async function SiteFlow({ id, estimate, leadsOn, isBelowStatus }: { id: string; estimate: EstimateOf; /** The page is of the map alone: it says how many sources work, and names no next step of its own. */ leadsOn?: boolean; /** The status line right above starts a run again already; one button is enough. */ isBelowStatus?: boolean }) {
  const { site, rows, words, user } = await sitePage(id);
  const { t } = words;
  const map = mapRows(rows);
  if (!map.sources.length && !map.work.length) {
    const run = rows.find((row) => row.kind === "run");
    const action = leadsOn && <Link href={`/sites/${site.id}`} className={buttonVariants()}>{t("addSite.seeNext")}</Link>;
    return run ? <EmptyState title={flowText(run, words)} description={t(run.ended ? "runs.map.endedHelp" : "runs.map.queuedHelp")} action={action} /> : <EmptyState title={t("runs.map.empty")} description={t("runs.map.emptyHelp")} action={action} />;
  }

  /** Of a source with several steps, such as the platforms, all that they have; nothing until each has said how much it is. */
  const total = (rows: FlowRow[]) => {
    const steps = rows.filter((row) => row.kind === "step").filter(({ state, code }) => state !== "done" || !code);
    return steps.length > 1 && steps.every((step) => step.total !== null) ? t("runs.map.count", { done: steps.reduce((sum, { done }) => sum + done, 0), total: steps.reduce((sum, step) => sum + step.total!, 0) }) : null;
  };
  const count = (row: FlowRow) => (row.kind === "step" && row.total !== null ? t("runs.map.count", { done: row.done, total: row.total }) : row.kind === "source" && row.at ? t(row.source === "gsc" || row.source === "ga4" ? "runs.map.readAt" : "runs.map.dataUntil", { when: siteTime(row.at, words) }) : t(`runs.states.${row.state}`));
  /** Connected, and nothing has come from it: not ready, whatever its access says. */
  const isEmpty = (row: FlowRow) => row.kind === "source" && row.state === "done" && !row.at;
  const sources: View["sources"]["rows"] = map.sources.map(({ id: source, row, all, feeds }) => {
    const several = source === "assistants" && all.length > 1;
    const done = (several ? all : [row]).reduce((sum: number, one: FlowRow) => sum + (one.kind === "step" ? one.done : 0), 0);
    const base = { id: source, name: t(`runs.map.sources.${source}.name`), gives: t(`runs.map.sources.${source}.gives`), feeds, lastEvent: done > 0 ? `${several ? source : row.id}:${done}` : undefined };
    const fact = several ? (total(all) ?? t(`runs.states.${row.state}`)) : count(row);
    if (isEmpty(row)) return { ...base, state: "waiting" as const, note: t("runs.map.noData") };
    if (row.state === "live" || row.state === "done") return { ...base, state: row.state, fact };
    if (row.state === "late") return { ...base, state: row.state, fact, note: row.at ? lateTime(row.at, words) : "" };
    return { ...base, state: row.state, note: row.state === "attention" || (row.kind === "step" && row.code) ? [...(several && total(all) ? [`${total(all)}.`] : []), flowText(row, words)].join(" ") : undefined, action: isBelowStatus && "ended" in row && row.ended ? null : rowAction(row, { t, siteId: site.id, admin: user.role === "admin", estimate }) };
  });
  const work: View["work"]["rows"] = map.work.map(({ id: step, row }) => ({
    id: step,
    name: t(`runs.map.work.${step}.name`),
    does: t(`runs.map.work.${step}.does`),
    state: row.state === "off" ? "waiting" : row.state,
    fact: row.state === "live" || row.state === "late" ? count(row) : row.paused && row.code === AT_LIMIT ? t("runs.map.stopped") : undefined,
  }));
  const results: View["results"]["rows"] = map.results.map(({ id: result }) => {
    const base = { id: result, name: t(`runs.map.results.${result}.name`), asks: t(`runs.map.results.${result}.asks`), note: t("runs.map.notCounted") };
    return result === "effect" ? { ...base, count: null } : { ...base, points: null };
  });

  const evidence = async (row: { id: string; name: string }, about: string, stepIds: string[], from: FlowRow[]): Promise<[string, Evidence]> => {
    const events = stepIds.length ? await withoutQueryValues(recentEvents(site.id, SHOWN, stepIds)) : [];
    const next = rows.find((plan) => plan.kind === "plan" && from.some((one) => one.kind === "step" && one.runKind === plan.runKind));
    const facts = [...from.map((one) => one.kind === "step" && one.missed ? flowText(one, words) : t("runs.sentence", { state: isEmpty(one) ? t("runs.map.noData") : t(`runs.states.${one.state}`), what: flowText(one, words) })), ...(next ? [flowText(next, words)] : [])];
    return [row.id, { name: row.name, about, facts, events: events.map((event) => ({ id: `${event.id}`, at: event.at.toISOString(), time: siteTime(event.at, words), marker: eventMark(event), title: eventText(event, words) })) }];
  };
  const isPlanned = rows.some((row) => row.kind === "plan" && row.runKind === "positions");
  const under = (ids: string[]) => map.sources.filter(({ id }) => ids.includes(id));
  const opened = await Promise.all([
    ...sources.map((row, i) => evidence(row, row.id === "google" && isPlanned ? `${row.gives}. ${t("runs.map.positionsRhythm")}` : row.gives, map.sources[i].stepIds, map.sources[i].all)),
    ...work.map((row, i) => evidence(row, row.does, map.work[i].stepIds, [map.work[i].row])),
    ...results.map((row, i) => evidence(row, row.asks, under(map.results[i].restsOn).flatMap(({ stepIds }) => stepIds), under(map.results[i].restsOn).map((source) => source.row))),
  ]);
  const ready = sources.filter(({ state }) => state === "done").length;
  // A source that is read just now works too.
  const works = sources.filter(({ state }) => state === "done" || state === "live").length;
  const needs = sources.filter(({ state }) => state === "attention").length;
  const current = work.findIndex(({ state }) => state === "live" || state === "late");
  return (
    <>
      {leadsOn && (
        <p className="text-sm" data-testid="sources-said">
          {t("runs.map.said", { hits: works, of: sources.length })} {needs > 0 && <span className="text-destructive">{t("runs.map.needs", { count: needs })}.</span>}
        </p>
      )}
      <FlowView
        still={user.reduceMotion}
        sources={{ title: t("runs.map.from"), note: t("runs.map.ready", { ready, all: sources.length }), rows: sources }}
        work={{ title: t("runs.map.through"), note: current >= 0 ? t("runs.map.step", { step: current + 1, all: work.length }) : t(work.length && work.every(({ state }) => state === "done") && !rows.some(({ kind }) => kind === "run") ? "runs.map.finished" : "runs.map.notRunning"), rows: work }}
        results={{ title: t("runs.map.out"), note: t("runs.map.notCountedYet"), rows: results }}
        evidence={Object.fromEntries(opened)}
      />
    </>
  );
}
