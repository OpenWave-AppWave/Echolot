import { and, eq, isNull } from "drizzle-orm";
import type { RoundView } from "@/lib/comparison";
import { db } from "@/platform/db/client";
import { type RivalChange, rivalChanges } from "@/platform/db/rivals";
import { firm, run } from "@/platform/db/schema";

/** The most firms a list of competitors holds. */
export const FIRMS_MOST = 5;
/** The price list of the provider on 2026-12-27: a request about links and each of its rows, the posts of a listing, and ten results of news. */
const [LINKS, LINK, POSTS, NEWS] = [0.024, 0.000036, 0.002, 0.002];
/** Rows of linking domains of one firm. */
const LINK_ROWS = 1000;
/** What one comparison adds to a measurement at most, in USD: linking domains, posts and press of every firm. */
export const comparisonEstimate = (firms: number) => firms * (LINKS + LINK_ROWS * LINK + POSTS + NEWS);
export const firmsOf = (siteId: string) => db.$count(firm, and(eq(firm.siteId, siteId), isNull(firm.until)));

const [DAYS, SHOWN] = [28, 3];
/** What was noticed at competitors in the 28 days before a measurement and by the measurement itself, since the one that the fall is counted from: a possible reason of a fall and never a proven one. Those with a consequence go first. */
export async function possibleReasons(siteId: string, runId: string, since: Date): Promise<RivalChange[]> {
  const [found] = await db.select({ at: run.createdAt, finishedAt: run.finishedAt }).from(run).where(and(eq(run.id, runId), eq(run.siteId, siteId)));
  if (!found) return [];
  const from = new Date(found.at.getTime() - DAYS * 86_400_000);
  // An article may be older than the day on which it was seen.
  const changes = (await rivalChanges(siteId, from, found.finishedAt ?? found.at)).filter(({ at, to }) => (at ? new Date(at) >= from : new Date(to) > since));
  return changes.toSorted((a, b) => Number(a.consequence === "inform") - Number(b.consequence === "inform")).slice(0, SHOWN);
}

/** Whether a task or a figure of the answers got worse in the measurement that judged the round, against the one before the round or the last one. */
export const isWorse = ({ tasks, result }: RoundView) =>
  tasks.some(({ moved }) => moved?.side === "worse") || [result?.before.compared, result?.previous].some((one) => one?.state === "ok" && one.figures.some(({ side }) => side === "worse"));
