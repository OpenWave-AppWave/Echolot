import { and, between, count, eq, max } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { type AnalyticsReport, analyticsRow, ANALYTICS_REPORTS, googleSource, runResult } from "@/platform/db/schema";
import { type Answer, analyticsReport, listKeyEvents, type ReportQuery } from "@/platform/providers/google";
import { type StepDefinition, StepError } from "@/platform/runs/steps";
import { addDays, addMonths, dayIn, monthPart, monthsIn } from "./days";
import { beginRead, chunks, clean, finished, keep, refused, type Source, stillReads, tokenFor, unitSource } from "./source";

// Google Analytics 4: sessions from assistants by the app's own expression, whatever channels the property has.

/** Where a session from an AI assistant comes from. */
export const AI_SOURCES = ".*(chatgpt\\.com|chat\\.openai\\.com|perplexity|gemini\\.google\\.com|claude\\.ai|copilot\\.microsoft\\.com|chat\\.deepseek\\.com|grok\\.com|you\\.com|phind\\.com).*";
export const isAiSource = (source: string) => new RegExp(`^${AI_SOURCES}$`, "i").test(source);

type Question = Pick<ReportQuery, "dimensions" | "metrics" | "only">;
/** The first dimension of each is the day. */
const REPORTS: Record<AnalyticsReport, Question> = {
  all: { dimensions: ["date"], metrics: ["sessions"] },
  ai: { dimensions: ["date", "landingPage", "sessionSource", "sessionMedium"], metrics: ["sessions"], only: { field: "sessionSource", regexp: AI_SOURCES } },
  direct: { dimensions: ["date"], metrics: ["sessions"], only: { field: "sessionDefaultChannelGroup", exact: "Direct" } },
  key_event: { dimensions: ["date", "eventName", "sessionSource", "sessionMedium"], metrics: ["keyEvents"] },
};
const HISTORY_MONTHS = 16;
const AGAIN_DAYS = 10;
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
    if (unit === "end") {
      const [{ stored }] = await db.select({ stored: count() }).from(runResult).where(eq(runResult.runStepId, context.runStepId));
      if (stored < analyticsUnits(range(source)).length - 1) throw new StepError("later", "too_many");
      return async (tx) => {
        if (!(await stillReads(tx, source))) return "unusable";
        const [{ until }] = await tx.select({ until: max(analyticsRow.day) }).from(analyticsRow).where(and(eq(analyticsRow.siteId, source.siteId), eq(analyticsRow.report, "all")));
        const [{ sync }] = await tx.select({ sync: googleSource.sync }).from(googleSource).where(and(eq(googleSource.siteId, source.siteId), eq(googleSource.kind, "ga4")));
        await finished(tx, source, { dataUntil: until, sync: { ...sync, history: true } });
      };
    }
    try {
      const token = await tokenFor(source);
      if (unit === "events") {
        const keyEvents = (await listKeyEvents(token, source.property)).map(clean);
        return async (tx) => {
          if (!(await stillReads(tx, source))) return "unusable";
          await tx.update(googleSource).set({ sync: { ...source.sync, keyEvents } }).where(and(eq(googleSource.siteId, source.siteId), eq(googleSource.kind, "ga4")));
        };
      }
      const [month, report] = unit.split(":") as [string, AnalyticsReport];
      const { from, to } = range(source);
      const { startDate, endDate } = monthPart(month, from, to);
      if (startDate > endDate) return;
      const rows: (typeof analyticsRow.$inferInsert)[] = [];
      const answers: Answer["raw"][] = [];
      for (let offset = 0; ; ) {
        context.signal.throwIfAborted();
        const page = await analyticsReport(token, source.property, { startDate, endDate, ...REPORTS[report], offset });
        answers.push(page.raw);
        for (const { keys, values } of page.rows) if (values[0] > 0) rows.push(rowOf(report, source.siteId, keys, values[0]));
        offset += page.rows.length;
        if (!page.rows.length || offset >= page.total) break;
      }
      return async (tx) => {
        if (!(await stillReads(tx, source))) return "unusable";
        await tx.delete(analyticsRow).where(and(eq(analyticsRow.siteId, source.siteId), eq(analyticsRow.report, report), between(analyticsRow.day, startDate, endDate)));
        for (const part of chunks(rows)) await tx.insert(analyticsRow).values(part).onConflictDoNothing();
        await keep(tx, source.siteId, answers);
      };
    } catch (error) {
      return refused(error, source);
    }
  },
};
