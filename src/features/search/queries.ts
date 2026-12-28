import { and, eq, gt, max, sql } from "drizzle-orm";
import { addDays } from "@/lib/days";
import { phraseOf } from "@/lib/phrases";
import { db } from "@/platform/db/client";
import { isHeld } from "@/platform/db/google-schema";
import { googleSource, searchRow } from "@/platform/db/schema";
import { isOperator } from "./propose";

const DAYS = 90;
/** Rarer ones may tell of one person. */
const FEWEST = 10;
const FIRST_PAGE = 10;
/** An address or a number of somebody. Asked of the words as they were typed: a phrase loses such signs. */
export const holdsPerson = (text: string) => /@|\d(?:[\s-]?\d){5}/.test(text);

/** Since when Search Console is counted for this site. Null: it holds nothing of the property that is chosen. */
export async function consoleSince(siteId: string): Promise<string | null> {
  const [source] = await db.select().from(googleSource).where(and(eq(googleSource.siteId, siteId), eq(googleSource.kind, "gsc")));
  // Until it is read anew, what is stored is of the property chosen before.
  if (!isHeld(source)) return null;
  const [{ last }] = await db.select({ last: max(searchRow.day) }).from(searchRow).where(and(eq(searchRow.siteId, siteId), eq(searchRow.grain, "query"), eq(searchRow.scope, "all")));
  return last && addDays(last, -DAYS);
}

/** What people typed when Google showed the website behind its first page, often enough to count, in 90 days. */
export async function queriesBehind(siteId: string): Promise<string[]> {
  const since = await consoleSince(siteId);
  if (!since) return [];
  const position = sql`sum(${searchRow.position} * ${searchRow.impressions}) / nullif(sum(${searchRow.impressions}), 0)`;
  const rows = await db.select({ text: sql<string>`${searchRow.keys}->>0` }).from(searchRow)
    .where(and(eq(searchRow.siteId, siteId), eq(searchRow.grain, "query"), eq(searchRow.scope, "all"), gt(searchRow.day, since)))
    .groupBy(sql`1`).having(sql`sum(${searchRow.impressions}) >= ${FEWEST} and ${position} > ${FIRST_PAGE}`).orderBy(sql`1`);
  return [...new Set(rows.filter(({ text }) => !isOperator(text) && !holdsPerson(text)).map(({ text }) => phraseOf(text)))];
}
