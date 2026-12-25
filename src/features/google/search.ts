import { and, between, count, eq, max } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { runResult, SEARCH_GRAINS, type SearchGrain, type SearchScope, searchRow } from "@/platform/db/schema";
import { type Answer, SEARCH_PAGE, searchReport } from "@/platform/providers/google";
import { type StepDefinition, StepError } from "@/platform/runs/steps";
import { addDays, addMonths, dayIn, monthPart, monthsIn } from "./days";
import { beginRead, chunks, clean, finished, keep, refused, type Source, stillReads, tokenFor, unitSource } from "./source";

// Search Console: every report month by month, so that a reading that stops goes on where it stood.

export const AI_SINCE = "2026-05-18";
const AI_GRAINS: SearchGrain[] = ["total", "page", "country", "device"];
const DIMENSIONS: Record<SearchGrain, string[]> = { total: [], page: ["page"], query: ["query"], page_query: ["page", "query"], country: ["country"], device: ["device"] };
/** Google keeps 16 months. */
const HISTORY_MONTHS = 16;
/** The last days that were read are read again: Google completes them late. */
const AGAIN_DAYS = 10;

/** The days a reading asks for: all of the history once, afterwards the last ones. */
function range({ sync, dataUntil, timeZone }: Source) {
  const today = dayIn(new Date(), timeZone!);
  return { from: sync.history ? addDays(dataUntil ?? today, -AGAIN_DAYS) : addMonths(today, -HISTORY_MONTHS), to: addDays(today, -1) };
}

export const searchUnits = ({ from, to }: { from: string; to: string }) => [
  ...monthsIn(from, to).flatMap((month) => [
    ...SEARCH_GRAINS.map((grain) => `${month}:all:${grain}`),
    ...(month >= AI_SINCE.slice(0, 7) ? AI_GRAINS.map((grain) => `${month}:ai:${grain}`) : []),
  ]),
  "end",
];

async function end(source: Source, runStepId: string, units: number) {
  // One that Google put off keeps the history open.
  const [{ stored }] = await db.select({ stored: count() }).from(runResult).where(eq(runResult.runStepId, runStepId));
  if (stored < units - 1) throw new StepError("later", "too_many");
  return async (tx: Parameters<typeof keep>[0]) => {
    if (!(await stillReads(tx, source))) return "unusable" as const;
    const [{ until }] = await tx.select({ until: max(searchRow.day) }).from(searchRow).where(and(eq(searchRow.siteId, source.siteId), eq(searchRow.grain, "total"), eq(searchRow.scope, "all")));
    await finished(tx, source, { dataUntil: until, sync: { ...source.sync, history: true } });
  };
}

export const READ_SEARCH: StepDefinition = {
  key: "read_search",
  units: async (context) => searchUnits(range(await beginRead(context, "gsc"))),
  run: async (unit, context) => {
    const source = await unitSource(context, "gsc");
    if (unit === "end") return end(source, context.runStepId, searchUnits(range(source)).length);
    const [month, scope, grain] = unit.split(":") as [string, SearchScope, SearchGrain];
    const { from, to } = range(source);
    const { startDate, endDate } = monthPart(month, scope === "ai" && from < AI_SINCE ? AI_SINCE : from, to);
    if (startDate > endDate) return;
    // shortcut: a month of one report is held in memory and written at once; split it into days for a website with millions of rows.
    const rows: (typeof searchRow.$inferInsert)[] = [];
    const answers: Answer["raw"][] = [];
    try {
      const token = await tokenFor(source);
      for (let startRow = 0; ; startRow += SEARCH_PAGE) {
        context.signal.throwIfAborted();
        const page = await searchReport(token, source.property, { startDate, endDate, dimensions: ["date", ...DIMENSIONS[grain]], ...(scope === "ai" && { scope: "generativeAi" }), startRow });
        answers.push(page.raw);
        for (const { keys: [day, ...keys], clicks, impressions, position } of page.rows)
          rows.push({ siteId: source.siteId, day, scope, grain, keys: keys.map(clean), clicks: Math.round(clicks), impressions: Math.round(impressions), position: scope === "ai" ? null : (position ?? null) });
        if (page.rows.length < SEARCH_PAGE) break;
      }
    } catch (error) {
      return refused(error, source);
    }
    return async (tx) => {
      if (!(await stillReads(tx, source))) return "unusable";
      await tx.delete(searchRow).where(and(eq(searchRow.siteId, source.siteId), eq(searchRow.grain, grain), eq(searchRow.scope, scope), between(searchRow.day, startDate, endDate)));
      for (const part of chunks(rows)) await tx.insert(searchRow).values(part).onConflictDoNothing();
      await keep(tx, source.siteId, answers);
    };
  },
};
