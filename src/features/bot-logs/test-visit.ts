import { and, between, desc, eq, gte, inArray, ne, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { botHit, LIVE_SOURCES, logSource } from "@/platform/db/schema";

// One visit that a member asks ChatGPT for proves that the logs come, and is not counted as a visit of a customer.

const TEST_MS = 15 * 60_000;
/** The visit bears the time of the website's clock, which may be behind by this much. */
const CLOCK_MS = 5 * 60_000;

/** Visits of ChatGPT that came in while the test waited. When they came is by our clock; an old line sent late proves nothing. */
const cameIn = (siteId: string, since: Date) =>
  and(eq(botHit.siteId, siteId), eq(botHit.bot, "ChatGPT-User"), eq(botHit.kind, "page"), inArray(botHit.source, [...LIVE_SOURCES]), gte(botHit.at, new Date(since.getTime() - CLOCK_MS)), between(botHit.receivedAt, since, new Date(since.getTime() + TEST_MS)));

/** Begins to wait, also again. False: nothing sends logs of this site. */
export const startTest = async (siteId: string, now = new Date()) => ((await db.update(logSource).set({ testStartedAt: now }).where(eq(logSource.siteId, siteId))).rowCount ?? 0) > 0;

/** Marks the first confirmed visit the test waits for. A redirect only when no page came with it: the page behind it would count. */
export const markTest = (siteId: string) =>
  db.transaction(async (tx) => {
    // Locked, so that two batches at once do not mark two.
    const [source] = await tx.select({ since: logSource.testStartedAt }).from(logSource).where(eq(logSource.siteId, siteId)).for("update");
    if (!source?.since) return;
    const came = and(cameIn(siteId, source.since), eq(botHit.verdict, "verified"));
    if (await tx.$count(botHit, and(came, eq(botHit.isTest, true)))) return;
    const [first] = await tx.select({ hash: botHit.hash }).from(botHit).where(came).orderBy(sql`coalesce(${botHit.status} between 300 and 399 and ${botHit.status} <> 304, false)`, botHit.at, botHit.hash).limit(1);
    if (first) await tx.update(botHit).set({ isTest: true }).where(and(eq(botHit.siteId, siteId), eq(botHit.hash, first.hash)));
  });

export type TestVisit = { state: "none" } | { state: "pending"; since: Date } | { state: "arrived"; at: Date; path: string } | { state: "missing"; reason: "silent" | "unverified" | "nothing" };

/** How the last test stands. `silent`: the sender did not call since it began. `unverified`: a visit came, from an address that is not known as ChatGPT's. */
export async function testOf(siteId: string, now = new Date()): Promise<TestVisit> {
  const [source] = await db.select({ since: logSource.testStartedAt, heartbeatAt: logSource.heartbeatAt }).from(logSource).where(eq(logSource.siteId, siteId));
  if (!source?.since) return { state: "none" };
  const { since, heartbeatAt } = source;
  const [marked] = await db.select({ at: botHit.at, path: botHit.path }).from(botHit).where(and(cameIn(siteId, since), eq(botHit.isTest, true))).orderBy(desc(botHit.receivedAt)).limit(1);
  if (marked) return { state: "arrived", ...marked };
  if (now.getTime() - since.getTime() < TEST_MS) return { state: "pending", since };
  if (!heartbeatAt || heartbeatAt < since) return { state: "missing", reason: "silent" };
  return { state: "missing", reason: (await db.$count(botHit, and(cameIn(siteId, since), ne(botHit.verdict, "verified")))) ? "unverified" : "nothing" };
}
