import { Panel } from "@/components/panel";
import { type TimelineEntryProps, TimelineList } from "@/components/timeline-list";
import { usd } from "@/lib/metrics";
import { withoutQueryValues } from "@/platform/db/client";
import * as dataforseo from "@/platform/providers/dataforseo";
import * as openrouter from "@/platform/providers/openrouter";
import { recentEvents } from "@/platform/runs/flow-data";
import { eventMark, eventText, flowText, siteTime } from "./flow-text";
import { sitePage } from "./site-parts";

/** "In the background now": what runs, the last three things that happened, what comes next. Stored events and plans only. */
export async function BackgroundStrip({ id }: { id: string }) {
  const [{ rows, words }, events] = await Promise.all([sitePage(id), sitePage(id).then(() => withoutQueryValues(recentEvents(id, 3)))]);
  const { t, now } = words;
  // The newest run of each kind is among the rows, the newest first.
  const last = rows.find((row) => row.kind === "step" || row.kind === "run");
  const costs = last ? await Promise.all((["dataforseo", "openrouter"] as const).map(async (tool) => ({ tool, cost: await withoutQueryValues({ dataforseo, openrouter }[tool].runCost(last.runId)) }))) : [];
  const entry = (key: string, at: Date, time: string, marker: TimelineEntryProps["marker"], title: string) => ({ id: key, at: at.toISOString(), time, marker, title });
  const items = [
    ...rows.filter(({ kind, state }) => kind === "step" && (state === "live" || state === "late")).map((row) => entry(row.id, now, t("runs.now"), row.state === "late" ? "warning" : "contact", flowText(row, words))),
    ...events.map((event) => entry(`event-${event.id}`, event.at, siteTime(event.at, words), eventMark(event.type), eventText(event, words))),
    ...rows.filter((row) => row.kind === "plan").slice(0, 1).map((row) => entry(row.id, row.at, words.format.relativeTime(row.at, now), row.at > now ? "neutral" : "warning", row.at > now ? t("runs.then", { run: t(`runs.kinds.${row.runKind}`), when: siteTime(row.at, words) }) : flowText(row, words))),
  ];
  return (
    <Panel title={t("runs.background")} variant="plain">
      {items.length ? <TimelineList label={t("runs.background")} items={items} /> : <p className="text-sm text-text-secondary">{t("runs.quiet")}</p>}
      {costs.map(({ tool, cost }) => cost && (
        <p key={tool} className="mt-3 text-xs text-muted-foreground">
          {[t("runs.cost", { name: t(`tools.${tool}.name`), run: t(`runs.kinds.${last!.runKind}`), when: siteTime(cost.at, words), cost: cost.total === null ? t("tools.noData") : words.format.number(Number(cost.total), usd) }), !cost.complete && t("tools.incomplete")].filter(Boolean).join(" ")}
        </p>
      ))}
    </Panel>
  );
}
