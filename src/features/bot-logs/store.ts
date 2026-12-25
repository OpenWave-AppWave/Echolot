import { createHash } from "node:crypto";
import { and, eq, inArray, lt, ne, sql } from "drizzle-orm";
import { ownOf } from "@/lib/own-address";
import { db } from "@/platform/db/client";
import { botHit, type HitSource, logDay, site, siteSource } from "@/platform/db/schema";
import { parseLine } from "./parse";
import { type Hit, oldest, sift, type Skip } from "./sift";
import { addressLists, judge, visitorOf } from "./verify";

/** Visits of one site and day that nobody confirmed: a scraper with a bot's name could otherwise fill the database. */
const MOST_IN_DOUBT = 20_000;
const ROWS_AT_ONCE = 1000;

/**
 * The same visit gives the same hash from a file, from the server or from the app. The host and the size are left out,
 * because not every format has them alike. Two equal visits within a second are one.
 */
const hashOf = (siteId: string, { at, method, target, status, agent }: Hit, ip: string | null) => createHash("sha256").update(JSON.stringify([siteId, at, method, target, status, agent, ip])).digest("base64url").slice(0, 22);

/** `known`: were there already. `limited`: over what a day may hold. */
export type Stored = { added: number; known: number; limited: number; verified: number; unverified: number; spoofed: number } & Partial<Record<Skip, number>>;

/** Stores the lines of bots among these and drops the rest. `days`: those the log covers, also when no bot came. Null: the site is gone. "no_lists": nobody could tell a real bot yet. */
export async function storeLines(siteId: string, { lines, days, until }: { lines: string[]; days: string[]; until: Date }, source: HitSource, now = new Date(), mostInDoubt = MOST_IN_DOUBT): Promise<Stored | null | "no_lists"> {
  const [about] = await db.select().from(site).where(eq(site.id, siteId));
  if (!about) return null;
  const lists = await addressLists();
  if (!lists.size) return "no_lists";
  const [own, skipped] = [ownOf(about), {} as Partial<Record<Skip, number>>];
  const rows = new Map<string, typeof botHit.$inferInsert>();
  let bots = 0;
  for (const text of lines) {
    const line = parseLine(text);
    const found = line ? sift(line, own, now) : { skip: "unreadable" as const };
    if ("skip" in found) {
      skipped[found.skip] = (skipped[found.skip] ?? 0) + 1;
      continue;
    }
    bots++;
    const { hit } = found;
    const [at, ip] = [new Date(hit.at), visitorOf(hit)];
    const hash = hashOf(siteId, hit, ip);
    rows.set(hash, { siteId, hash, at, receivedAt: now, host: hit.host, bot: hit.bot, kind: hit.kind, method: hit.method, path: hit.target, status: hit.status, bytes: hit.bytes, fromCache: hit.fromCache, userAgent: hit.agent, ip, source, ...judge({ bot: hit.bot, ip, at }, lists, now) });
  }
  return db.transaction(async (tx) => {
    // Two files at once must not pass the limit together.
    const [held] = await tx.select({ id: site.id }).from(site).where(eq(site.id, siteId)).for("no key update");
    if (!held) return null;
    const there = rows.size ? await tx.select({ hash: botHit.hash }).from(botHit).where(and(eq(botHit.siteId, siteId), sql`${botHit.hash} = any(${sql.param([...rows.keys()])}::text[])`)) : [];
    for (const { hash } of there) rows.delete(hash);
    const dayOf = (at: Date) => at.toISOString().slice(0, 10);
    const doubtful = [...new Set([...rows.values()].filter(({ verdict }) => verdict !== "verified").map(({ at }) => dayOf(at)))];
    const utcDay = sql<string>`to_char(${botHit.at} at time zone 'UTC', 'YYYY-MM-DD')`;
    const ranges = doubtful.map((day) => sql`(${botHit.at} >= ${`${day}T00:00:00Z`}::timestamptz and ${botHit.at} < ${`${day}T00:00:00Z`}::timestamptz + interval '1 day')`);
    const inDoubt = ranges.length ? await tx.select({ day: utcDay, count: sql<number>`count(*)::int` }).from(botHit).where(and(eq(botHit.siteId, siteId), ne(botHit.verdict, "verified"), sql`(${sql.join(ranges, sql` or `)})`)).groupBy(utcDay) : [];
    const counted = new Map(inDoubt.map(({ day, count }) => [day, count]));
    const added = [...rows.values()].filter(({ verdict, at }) => {
      if (verdict === "verified") return true;
      const count = (counted.get(dayOf(at)) ?? 0) + 1;
      counted.set(dayOf(at), count);
      return count <= mostInDoubt;
    });
    for (let from = 0; from < added.length; from += ROWS_AT_ONCE) await tx.insert(botHit).values(added.slice(from, from + ROWS_AT_ONCE));
    const covered = [...new Set(days)].filter((day) => day >= dayOf(oldest(now)) && day <= dayOf(new Date(now.getTime() + 86_400_000)));
    if (covered.length) await tx.insert(logDay).values(covered.map((day) => ({ siteId, day, receivedAt: now }))).onConflictDoUpdate({ target: [logDay.siteId, logDay.day], set: { receivedAt: now } });
    if (covered.length || bots) {
      const lastSuccessAt = until < now ? until : now;
      // Files say what was, not that logs keep coming: the source stays as it is.
      await tx.insert(siteSource).values({ siteId, kind: "logs", state: "not_connected", lastSuccessAt }).onConflictDoUpdate({ target: [siteSource.siteId, siteSource.kind], set: { lastSuccessAt: sql`greatest(${siteSource.lastSuccessAt}, excluded.last_success_at)` } });
    }
    const verdicts = { verified: 0, unverified: 0, spoofed: 0 };
    for (const { verdict } of added) verdicts[verdict]++;
    return { added: added.length, known: bots - rows.size, limited: rows.size - added.length, ...verdicts, ...skipped };
  });
}

/** Deletes visits and days older than 24 months. */
export async function dropOldHits(now = new Date(), atOnce = 10_000) {
  const before = oldest(now);
  await db.delete(logDay).where(lt(logDay.day, before.toISOString().slice(0, 10)));
  for (;;) {
    const old = db.select({ row: sql`ctid` }).from(botHit).where(lt(botHit.at, before)).limit(atOnce);
    const { rowCount } = await db.delete(botHit).where(inArray(sql`ctid`, old));
    if ((rowCount ?? 0) < atOnce) return;
  }
}
