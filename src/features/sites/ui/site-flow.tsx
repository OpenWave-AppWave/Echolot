import type { ComponentProps } from "react";
import { EmptyState } from "@/components/empty-state";
import { withoutQueryValues } from "@/platform/db/client";
import type { FlowRow } from "@/platform/runs/flow";
import { recentEvents } from "@/platform/runs/flow-data";
import { mapRows } from "../map";
import { eventMark, eventText, flowText, lateTime, siteTime } from "./flow-text";
import { type Evidence, FlowView } from "./flow-view";
import { rowAction } from "./row-action";
import { sitePage } from "./site-parts";

type View = ComponentProps<typeof FlowView>;

/** Events a row opens into. */
const SHOWN = 20;

/** Where the data comes from, what is done with it and what it says, with the evidence behind every row. */
export async function SiteFlow({ id }: { id: string }) {
  const { site, rows, words, user } = await sitePage(id);
  const { t } = words;
  const map = mapRows(rows);
  if (!map.sources.length && !map.work.length) return <EmptyState title={t("runs.map.empty")} description={t("runs.map.emptyHelp")} />;

  const count = (row: FlowRow) => (row.kind === "step" && row.total !== null ? t("runs.map.count", { done: row.done, total: row.total }) : row.kind === "source" && row.at ? t("runs.map.dataUntil", { when: siteTime(row.at, words) }) : t(`runs.states.${row.state}`));
  const sources: View["sources"]["rows"] = map.sources.map(({ id: source, row, feeds }) => {
    const base = { id: source, name: t(`runs.map.sources.${source}.name`), gives: t(`runs.map.sources.${source}.gives`), feeds, lastEvent: row.kind === "step" && row.done > 0 ? `${row.id}:${row.done}` : undefined };
    if (row.state === "live" || row.state === "done") return { ...base, state: row.state, fact: count(row) };
    if (row.state === "late") return { ...base, state: row.state, fact: count(row), note: row.at ? lateTime(row.at, words) : "" };
    return { ...base, state: row.state, note: row.state === "attention" ? flowText(row, words) : undefined, action: rowAction(row, { t, siteId: site.id, admin: user.role === "admin" }) };
  });
  const work: View["work"]["rows"] = map.work.map(({ id: step, row }) => ({
    id: step,
    name: t(`runs.map.work.${step}.name`),
    does: t(`runs.map.work.${step}.does`),
    state: row.state === "off" ? "waiting" : row.state,
    fact: row.state === "live" || row.state === "late" ? count(row) : undefined,
  }));
  const results: View["results"]["rows"] = map.results.map(({ id: result }) => {
    const base = { id: result, name: t(`runs.map.results.${result}.name`), asks: t(`runs.map.results.${result}.asks`), note: t("runs.map.notCounted") };
    return result === "effect" ? { ...base, count: null } : { ...base, points: null };
  });

  const plan = rows.find((row) => row.kind === "plan");
  const evidence = async (row: { id: string; name: string }, about: string, stepIds: string[]): Promise<[string, Evidence]> => {
    const events = stepIds.length ? await withoutQueryValues(recentEvents(site.id, SHOWN, stepIds)) : [];
    return [row.id, { name: row.name, about, next: plan ? flowText(plan, words) : null, events: events.map((event) => ({ id: `${event.id}`, at: event.at.toISOString(), time: siteTime(event.at, words), marker: eventMark(event.type), title: eventText(event, words) })) }];
  };
  const stepsOf = (id: string) => map.sources.find((source) => source.id === id)?.stepIds ?? [];
  const opened = await Promise.all([
    ...sources.map((row) => evidence(row, row.gives, stepsOf(row.id))),
    ...work.map((row, i) => evidence(row, row.does, map.work[i].stepIds)),
    ...results.map((row, i) => evidence(row, row.asks, map.results[i].restsOn.flatMap(stepsOf))),
  ]);
  const ready = sources.filter(({ state }) => state === "done").length;
  const current = work.findIndex(({ state }) => state === "live" || state === "late");
  return (
    <FlowView
      still={user.reduceMotion}
      sources={{ title: t("runs.map.from"), note: t("runs.map.ready", { ready, all: sources.length }), rows: sources }}
      work={{ title: t("runs.map.through"), note: current >= 0 ? t("runs.map.step", { step: current + 1, all: work.length }) : t(work.length && work.every(({ state }) => state === "done") ? "runs.map.finished" : "runs.map.notRunning"), rows: work }}
      results={{ title: t("runs.map.out"), note: t("runs.map.notCountedYet"), rows: results }}
      evidence={Object.fromEntries(opened)}
    />
  );
}
