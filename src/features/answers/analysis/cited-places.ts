import { inArray } from "drizzle-orm";
import type { SourceType } from "@/platform/db/answer-kinds";
import { db } from "@/platform/db/client";
import { sourceDomain } from "@/platform/db/schema";
import { reportOf } from "./judged";
import { restingOn } from "./page";

/** Websites that buying answers with a search rest on while they do not name the firm, those of the most answers first. `at` null: nobody asked in this run. */
export async function citedPlaces(siteId: string, runId: string): Promise<{ cited: { host: string; type: SourceType | null; answers: number; urls: string[] }[]; asked: number; at: string | null }> {
  const report = await reportOf(siteId, runId);
  const { buying, by } = report ? restingOn(report.answers, report.us.own) : { buying: [], by: new Map<string, never[]>() };
  if (!buying.length) return { cited: [], asked: 0, at: null };
  const types = by.size ? await db.select({ host: sourceDomain.host, type: sourceDomain.type }).from(sourceDomain).where(inArray(sourceDomain.host, [...by.keys()])) : [];
  const cited = [...by].flatMap(([host, of]) => {
    // Of an answer that nobody could read, it is not known whether it names the firm.
    const without = of.filter(({ one: { outcome } }) => outcome.standing !== "ours" && outcome.standing !== "unread" && outcome.standing !== "uncertain");
    const urls = Map.groupBy(without.flatMap(({ one }) => [...new Set(one.sources.filter((source) => source.cited && source.host === host).map(({ url }) => url))]), (url) => url);
    return without.length ? [{ host, type: types.find((one) => one.host === host)?.type ?? null, answers: without.length, urls: [...urls].sort(([, a], [, b]) => b.length - a.length).map(([url]) => url) }] : [];
  });
  return { cited: cited.sort((a, b) => b.answers - a.answers || a.host.localeCompare(b.host)), asked: buying.length, at: new Date(Math.max(...buying.map(({ answeredAt }) => answeredAt.getTime()))).toISOString() };
}
