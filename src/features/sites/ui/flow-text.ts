import type { getFormatter, getTranslations } from "next-intl/server";
import { reasonText } from "@/platform/providers/reasons";
import type { FlowRow } from "@/platform/runs/flow";
import type { FlowEvent } from "@/platform/runs/flow-data";

export type Words = { t: Awaited<ReturnType<typeof getTranslations<never>>>; format: Awaited<ReturnType<typeof getFormatter>>; now: Date; timeZone: string };

const DAY = 86_400_000;

/** A time in the site's zone: the hour alone today, the weekday within a week, otherwise the date. */
export function siteTime(at: Date, { format, now, timeZone }: Omit<Words, "t">) {
  const day = (date: Date) => format.dateTime(date, { dateStyle: "short", timeZone });
  const hour = { hour: "numeric", minute: "2-digit", timeZone } as const;
  if (day(at) === day(now)) return format.dateTime(at, hour);
  return format.dateTime(at, Math.abs(at.getTime() - now.getTime()) < 6 * DAY ? { weekday: "long", ...hour } : { day: "numeric", month: "long", ...hour });
}

/** What a row of the flow says after the word of its state. The sentence, the list and the map take it from here. */
export function flowText(row: FlowRow, words: Words): string {
  const { t } = words;
  switch (row.kind) {
    case "worker":
      return row.since ? t("runs.workerSilent", { when: siteTime(row.since, words) }) : t("runs.workerNever");
    case "source":
      if (row.state === "attention") return t("runs.because", { what: t(`runs.sources.${row.source}`), reason: `${reasonText(t, row.code)}${row.code === "logs_silent" && row.at ? `, ${t("runs.lastSignal", { when: siteTime(row.at, words) })}` : ""}` });
      // The time is that of the last reading. Until which day Google's data reaches is said on the page of the traffic.
      return row.at ? t(row.source === "gsc" || row.source === "ga4" ? "runs.readAt" : "runs.dataUntil", { what: t(`runs.sources.${row.source}`), when: siteTime(row.at, words) }) : t(`runs.sources.${row.source}`);
    case "run":
      return t(row.state === "attention" ? "runs.runFailed" : row.state === "live" ? "runs.runUnderWay" : "runs.runQueued", { run: t(`runs.kinds.${row.runKind}`) });
    case "plan":
      return t(row.at > words.now ? "runs.next" : "runs.overdue", { run: t(`runs.kinds.${row.runKind}`), when: siteTime(row.at, words) });
    case "step": {
      const what = t.has(`runs.steps.${row.key}`) ? t(`runs.steps.${row.key}`, { platform: row.platform ?? "" }) : row.key;
      if (row.state === "late" && row.at) return t("runs.lateFor", { what, time: lateTime(row.at, words) });
      if (row.missed) return t("runs.missed", { what: row.total === null ? what : t("runs.count", { what, done: row.done, total: row.total }), reason: reasonText(t, row.code) });
      if (row.state === "done" && row.code) return t("runs.skipped", { what, reason: reasonText(t, row.code) });
      const counted = row.total === null ? what : t("runs.count", { what, done: row.done, total: row.total });
      if (row.state === "attention" || row.code) return t(row.state === "attention" ? "runs.because" : row.held ? "runs.goesOn" : "runs.repeatLater", { what: counted, reason: reasonText(t, row.code) });
      return counted;
    }
  }
}

/** How long nothing new has come since then: "14 min". */
export function lateTime(at: Date, { format, now }: Pick<Words, "format" | "now">) {
  const ms = now.getTime() - at.getTime();
  const minutes = Math.floor(ms / 60_000);
  const [value, unit] = minutes < 1 ? [Math.floor(ms / 1000), "second"] : minutes < 120 ? [minutes, "minute"] : [Math.floor(minutes / 60), "hour"];
  return format.number(value, { style: "unit", unit, unitDisplay: "short" });
}

/** One stored event as a sentence. */
export function eventText({ type, code, done, total, runKind, key, platform }: FlowEvent, { t }: Pick<Words, "t">): string {
  const run = runKind ? t(`runs.kinds.${runKind}`) : "";
  const what = key ? (t.has(`runs.steps.${key}`) ? t(`runs.steps.${key}`, { platform: platform ?? "" }) : key) : "";
  if (type === "run_finished") return t(code === "done" ? "runs.events.run_done" : code === "partial" ? "runs.events.run_partial" : "runs.events.run_failed", { run });
  if (type === "step_failed") return t("runs.events.step_failed", { what: total === null ? what : t("runs.count", { what, done: done ?? 0, total }) });
  if (type === "step_done" && code) return t("runs.skipped", { what, reason: reasonText(t, code) });
  if (type === "result_stored" && code) return t("runs.events.result_unusable", { what, done: done ?? 0, total: total ?? 0 });
  return t(`runs.events.${type}`, { run, what, done: done ?? 0, total: total ?? 0 });
}
const EVENT_MARK = { result_stored: "success", step_done: "success", step_waiting: "warning", step_failed: "danger" } as const;
export const eventMark = ({ type, code }: Pick<FlowEvent, "type" | "code">) => (type === "result_stored" && code ? "danger" : type === "step_done" && code ? "system" : type in EVENT_MARK ? EVENT_MARK[type as keyof typeof EVENT_MARK] : "system");
