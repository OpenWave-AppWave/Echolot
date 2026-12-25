import { and, between, eq, max } from "drizzle-orm";
import { type AnalyticsReport, analyticsRow, ANALYTICS_REPORTS } from "@/platform/db/schema";
import { type Answer, analyticsReport, listKeyEvents, REPORT_PAGE, type ReportQuery } from "@/platform/providers/google";
import type { StepDefinition } from "@/platform/runs/steps";
import { addDays, addMonths, dayIn, monthPart, monthsIn } from "@/lib/days";
import { scopeOf } from "./scope";
import { AGAIN_DAYS, beginRead, CAP, chunks, clean, endOfReading, isRead, keep, refused, SMALLEST_PAGE, type Source, tokenFor, tooLarge, unitDone, unitSource } from "./source";

// Google Analytics 4: sessions from assistants by the app's own expression, whatever channels the property has.

/** Where a session from an AI assistant comes from. */
export const AI_SOURCES = ".*(chatgpt\\.com|chat\\.openai\\.com|perplexity|gemini\\.google\\.com|claude\\.ai|copilot\\.microsoft\\.com|chat\\.deepseek\\.com|grok\\.com|you\\.com|phind\\.com).*";
export const isAiSource = (source: string) => new RegExp(`^${AI_SOURCES}$`, "i").test(source);

type Question = Pick<ReportQuery, "dimensions" | "metrics" | "only">;
/** The first dimension of each is the day. */
const REPORTS: Record<AnalyticsReport, Question> = {
  all: { dimensions: ["date"], metrics: ["sessions"] },
  ai: { dimensions: ["date", "landingPage", "sessionSource", "sessionMedium"], metrics: ["sessions"], only: [{ field: "sessionSource", regexp: AI_SOURCES }] },
  direct: { dimensions: ["date"], metrics: ["sessions"], only: [{ field: "sessionDefaultChannelGroup", exact: "Direct" }] },
  key_event: { dimensions: ["date", "eventName", "sessionSource", "sessionMedium"], metrics: ["keyEvents"] },
};
const HISTORY_MONTHS = 16;
/** Analytics completes a day within 48 hours. */
const COMPLETE_AFTER_DAYS = 2;

function range({ sync, dataUntil, timeZone }: Source) {
  const today = dayIn(new Date(), timeZone!);
  return { from: sync.history ? addDays(dataUntil ?? today, -AGAIN_DAYS) : addMonths(today, -HISTORY_MONTHS), to: addDays(today, -COMPLETE_AFTER_DAYS) };
}

export const analyticsUnits = ({ from, to }: { from: string; to: string }) => ["events", ...monthsIn(from, to).flatMap((month) => ANALYTICS_REPORTS.map((report) => `${month}:${report}`)), "end"];

function rowOf(report: AnalyticsReport, siteId: string, keys: string[], value: number): typeof analyticsRow.$inferInsert {
  const [date, ...rest] = keys.map(clean);
  const base = { siteId, report, day: `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}` };
  if (report === "ai") return { ...base, page: rest[0], source: rest[1], medium: rest[2], sessions: Math.round(value) };
  if (report === "key_event") return { ...base, event: rest[0], source: rest[1], medium: rest[2], keyEvents: value };
  return { ...base, sessions: Math.round(value) };
}

export const READ_ANALYTICS: StepDefinition = {
  key: "read_analytics",
  units: async (context) => analyticsUnits(range(await beginRead(context, "ga4"))),
  run: async (unit, context) => {
    const source = await unitSource(context, "ga4");
    if (unit === "end")
      return endOfReading(source, context, analyticsUnits(range(source)), async (tx) => (await tx.select({ until: max(analyticsRow.day) }).from(analyticsRow).where(and(eq(analyticsRow.siteId, source.siteId), eq(analyticsRow.report, "all"))))[0].until);
    try {
      const token = await tokenFor(source);
      if (unit === "events") {
        const { keyEvents, raw } = await listKeyEvents(token, source.property);
        return unitDone(source, unit, async (tx) => {
          await keep(tx, source, "key_events", [raw]);
          return { keyEvents: keyEvents.map(clean) };
        });
      }
      const [month, report] = unit.split(":") as [string, AnalyticsReport];
      const { from, to } = range(source);
      const { startDate, endDate } = monthPart(month, from, to);
      if (startDate > endDate) return unitDone(source, unit, async () => {});
      if (isRead(source, unit, { startDate, endDate }, dayIn(new Date(), source.timeZone!))) return;
      const rows: (typeof analyticsRow.$inferInsert)[] = [];
      const answers: Answer["raw"][] = [];
      const { only = [], ...question } = REPORTS[report];
      const ofSite = (await scopeOf(source.siteId)).only;
      let cut = false;
      for (let offset = 0, limit = REPORT_PAGE; ; ) {
        context.signal.throwIfAborted();
        const page = await analyticsReport(token, source.property, { startDate, endDate, ...question, only: [...ofSite, ...only], offset, limit }).catch((error) => {
          if (tooLarge(error)) return null;
          throw error;
        });
        if (!page) {
          cut = limit <= SMALLEST_PAGE;
          if (cut) break;
          limit = Math.floor(limit / 4);
          continue;
        }
        answers.push(page.raw);
        for (const { keys, values } of page.rows) if (values[0] > 0) rows.push(rowOf(report, source.siteId, keys, values[0]));
        offset += page.rows.length;
        const more = page.rows.length > 0 && offset < page.total;
        cut = rows.length > CAP.rows || (more && offset >= CAP.rows);
        if (!more || cut) break;
      }
      return unitDone(source, unit, async (tx, sync) => {
        await tx.delete(analyticsRow).where(and(eq(analyticsRow.siteId, source.siteId), eq(analyticsRow.report, report), between(analyticsRow.day, startDate, endDate)));
        for (const part of chunks(rows.slice(0, CAP.rows))) await tx.insert(analyticsRow).values(part).onConflictDoNothing();
        await keep(tx, source, report, answers, { from: startDate, to: endDate });
        if (cut) return { cut: [...new Set([...(sync.cut ?? []), unit])] };
      });
    } catch (error) {
      return refused(error, source);
    }
  },
};
