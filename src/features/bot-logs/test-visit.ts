import { and, desc, eq, gte, inArray, lt, lte, ne, not, or, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { botHit, LIVE_SOURCES, logSource } from "@/platform/db/schema";
import { silentSince } from "./silence";

// One visit that a member asks ChatGPT for proves that the logs come, and is not counted as a visit of a customer.

const TEST_MS = 15 * 60_000;
/** The visit bears the time of the website's clock, which may be behind by this much. */
const CLOCK_MS = 5 * 60_000;

/**
 * Visits of ChatGPT of the time the test waited. One that the sender brought later counts too, when it was made in that time;
 * an old line sent late proves nothing.
 */
function cameIn(siteId: string, since: Date) {
  const end = new Date(since.getTime() + TEST_MS);
  return and(eq(botHit.siteId, siteId), eq(botHit.bot, "ChatGPT-User"), eq(botHit.kind, "page"), inArray(botHit.source, [...LIVE_SOURCES]), gte(botHit.at, new Date(since.getTime() - CLOCK_MS)), gte(botHit.receivedAt, since), or(lte(botHit.receivedAt, end), lt(botHit.at, end)));
}
const isRedirect = sql`coalesce(${botHit.status} between 300 and 399 and ${botHit.status} <> 304, false)`;

/** Begins to wait, also again. False: nothing sends logs of this site. */
export const startTest = async (siteId: string, now = new Date()) => ((await db.update(logSource).set({ testStartedAt: now }).where(eq(logSource.siteId, siteId))).rowCount ?? 0) > 0;

/** Marks the first confirmed visit the test waits for. A redirect only until its page comes: the page would count as a visit. */
export const markTest = (siteId: string) =>
  db.transaction(async (tx) => {
    // Locked, so that two batches at once do not mark two.
    const [source] = await tx.select({ since: logSource.testStartedAt }).from(logSource).where(eq(logSource.siteId, siteId)).for("update");
    if (!source?.since) return;
    const came = and(cameIn(siteId, source.since), eq(botHit.verdict, "verified"));
    if (await tx.$count(botHit, and(came, eq(botHit.isTest, true), not(isRedirect)))) return;
    const [first] = await tx.select({ hash: botHit.hash }).from(botHit).where(came).orderBy(isRedirect, botHit.at, botHit.hash).limit(1);
    if (first) await tx.update(botHit).set({ isTest: true }).where(and(eq(botHit.siteId, siteId), eq(botHit.hash, first.hash)));
  });

export type TestVisit =
  | { state: "none" }
  | { state: "pending"; since: Date }
  | { state: "arrived"; at: Date; path: string; status: number | null }
  | { state: "missing"; reason: "silent" | "quiet" | "stale" | "unverified" | "nothing" };

/**
 * How the last test stands. `silent`: the sender did not call since it began. `quiet`: nor did an app or a plugin, which calls only when
 * somebody visits. `unverified`: a visit came, from an address that is not known as ChatGPT's. `stale`: the script calls, but
 * its log was not written since the test began.
 */
export async function testOf(siteId: string, now = new Date()): Promise<TestVisit> {
  const [source] = await db.select({ since: logSource.testStartedAt, kind: logSource.kind, heartbeatAt: logSource.heartbeatAt, writtenAt: logSource.writtenAt }).from(logSource).where(eq(logSource.siteId, siteId));
  if (!source?.since) return { state: "none" };
  const { since, kind, heartbeatAt, writtenAt } = source;
  const [marked] = await db.select({ at: botHit.at, path: botHit.path, status: botHit.status }).from(botHit).where(and(cameIn(siteId, since), eq(botHit.isTest, true))).orderBy(isRedirect, desc(botHit.receivedAt)).limit(1);
  if (marked) return { state: "arrived", ...marked };
  if (now.getTime() - since.getTime() < TEST_MS) return { state: "pending", since };
  if (!heartbeatAt || heartbeatAt < since) return { state: "missing", reason: kind !== "server" && heartbeatAt && !silentSince(source, now) ? "quiet" : "silent" };
  if (await db.$count(botHit, and(cameIn(siteId, since), ne(botHit.verdict, "verified")))) return { state: "missing", reason: "unverified" };
  return { state: "missing", reason: kind === "server" && (!writtenAt || writtenAt < since) ? "stale" : "nothing" };
}
