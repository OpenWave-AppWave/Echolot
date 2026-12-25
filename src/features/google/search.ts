import { and, between, eq, max } from "drizzle-orm";
import { SEARCH_GRAINS, type SearchGrain, type SearchScope, searchRow } from "@/platform/db/schema";
import { type Answer, SEARCH_PAGE, searchReport } from "@/platform/providers/google";
import type { StepDefinition } from "@/platform/runs/steps";
import { addDays, addMonths, dayIn, monthPart, monthsIn } from "@/lib/days";
import { scopeOf } from "./scope";
import { AGAIN_DAYS, beginRead, CAP, chunks, clean, endOfReading, isRead, keep, refused, SMALLEST_PAGE, type Source, tokenFor, tooLarge, unitDone, unitSource } from "./source";

// Search Console: every report month by month, so that a reading that stops goes on where it stood.

export const AI_SINCE = "2026-05-18";
const AI_GRAINS: SearchGrain[] = ["total", "page", "country", "device"];
const DIMENSIONS: Record<SearchGrain, string[]> = { total: [], page: ["page"], query: ["query"], page_query: ["page", "query"], country: ["country"], device: ["device"] };
/** Google keeps 16 months. */
const HISTORY_MONTHS = 16;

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

export const READ_SEARCH: StepDefinition = {
  key: "read_search",
  units: async (context) => searchUnits(range(await beginRead(context, "gsc"))),
  run: async (unit, context) => {
    const source = await unitSource(context, "gsc");
    if (unit === "end")
      return endOfReading(source, context, searchUnits(range(source)), async (tx) => (await tx.select({ until: max(searchRow.day) }).from(searchRow).where(and(eq(searchRow.siteId, source.siteId), eq(searchRow.grain, "total"), eq(searchRow.scope, "all"))))[0].until);
    const [month, scope, grain] = unit.split(":") as [string, SearchScope, SearchGrain];
    const { from, to } = range(source);
    const { startDate, endDate } = monthPart(month, scope === "ai" && from < AI_SINCE ? AI_SINCE : from, to);
    if (startDate > endDate) return unitDone(source, unit, async () => {});
    if (isRead(source, unit, { startDate, endDate }, dayIn(new Date(), source.timeZone!))) return;
    // shortcut: a month of one report is held in memory and written at once, at most CAP rows of it.
    const rows: (typeof searchRow.$inferInsert)[] = [];
    const answers: Answer["raw"][] = [];
    let cut = false;
    try {
      const token = await tokenFor(source);
      const { page: ofSite } = await scopeOf(source.siteId);
      for (let startRow = 0, size = SEARCH_PAGE; ; ) {
        context.signal.throwIfAborted();
        const page = await searchReport(token, source.property, { startDate, endDate, dimensions: ["date", ...DIMENSIONS[grain]], ...(scope === "ai" && { scope: "generativeAi" }), page: ofSite, startRow, rowLimit: size }).catch((error) => {
          if (tooLarge(error)) return null;
          throw error;
        });
        if (!page) {
          cut = size <= SMALLEST_PAGE;
          if (cut) break;
          size = Math.floor(size / 4);
          continue;
        }
        answers.push(page.raw);
        for (const { keys: [day, ...keys], clicks, impressions, position } of page.rows)
          rows.push({ siteId: source.siteId, day, scope, grain, keys: keys.map(clean), clicks: Math.round(clicks), impressions: Math.round(impressions), position: scope === "ai" ? null : (position ?? null) });
        startRow += page.rows.length;
        const more = page.rows.length === size;
        cut = rows.length > CAP.rows || (more && rows.length >= CAP.rows);
        if (!more || cut) break;
      }
    } catch (error) {
      return refused(error, source);
    }
    return unitDone(source, unit, async (tx, sync) => {
      await tx.delete(searchRow).where(and(eq(searchRow.siteId, source.siteId), eq(searchRow.grain, grain), eq(searchRow.scope, scope), between(searchRow.day, startDate, endDate)));
      for (const part of chunks(rows.slice(0, CAP.rows))) await tx.insert(searchRow).values(part).onConflictDoNothing();
      await keep(tx, source, `${scope}:${grain}`, answers, { from: startDate, to: endDate });
      if (cut) return { cut: [...new Set([...(sync.cut ?? []), unit])] };
    });
  },
};
