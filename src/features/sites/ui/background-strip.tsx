import { Panel } from "@/components/panel";
import { type TimelineEntryProps, TimelineList } from "@/components/timeline-list";
import { withoutQueryValues } from "@/platform/db/client";
import { recentEvents } from "@/platform/runs/flow-data";
import { eventMark, eventText, flowText, siteTime } from "./flow-text";
import { sitePage } from "./site-parts";

/** "In the background now": what runs, the last three things that happened, what comes next. Stored events and plans only. */
export async function BackgroundStrip({ id }: { id: string }) {
  const [{ rows, words }, events] = await Promise.all([sitePage(id), sitePage(id).then(() => withoutQueryValues(recentEvents(id, 3)))]);
  const { t, now } = words;
  const entry = (key: string, at: Date, time: string, marker: TimelineEntryProps["marker"], title: string) => ({ id: key, at: at.toISOString(), time, marker, title });
  const items = [
    ...rows.filter(({ kind, state }) => kind === "step" && (state === "live" || state === "late")).map((row) => entry(row.id, now, t("runs.now"), row.state === "late" ? "warning" : "contact", flowText(row, words))),
    ...events.map((event) => entry(`event-${event.id}`, event.at, siteTime(event.at, words), eventMark(event.type), eventText(event, words))),
    ...rows.filter((row) => row.kind === "plan").slice(0, 1).map((row) => entry(row.id, row.at, words.format.relativeTime(row.at, now), row.at > now ? "neutral" : "warning", row.at > now ? t("runs.then", { run: t(`runs.kinds.${row.runKind}`), when: siteTime(row.at, words) }) : flowText(row, words))),
  ];
  return (
    <Panel title={t("runs.background")} variant="plain">
      {items.length ? <TimelineList label={t("runs.background")} items={items} /> : <p className="text-sm text-text-secondary">{t("runs.quiet")}</p>}
    </Panel>
  );
}
