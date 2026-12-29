import { createHash } from "node:crypto";
import { and, eq, inArray, isNotNull, lt, ne, sql } from "drizzle-orm";
import { dayIn } from "@/lib/days";
import { ownOf } from "@/lib/own-address";
import { db } from "@/platform/db/client";
import { botHit, type HitSource, logAlive, logDay, site, siteSource } from "@/platform/db/schema";
import { parseLine } from "./parse";
import { type Hit, oldest, sift, type Skip } from "./sift";
import { addressLists, judge, RECENT_MS, visitorOf } from "./verify";

/**
 * Visits of one site and day. `inDoubt`: nobody confirmed them. `passedOn`: only an address that was passed on did, which a
 * scraper may write; apart, so that false names cannot push these out.
 */
const MOST = { inDoubt: 20_000, passedOn: 20_000, confirmed: 200_000 };
const ROWS_AT_ONCE = 1000;
/** Clocks differ a little; a line further in the future says that the one of the server is wrong. */
const CLOCK_MS = 5 * 60_000;

/**
 * The same visit gives the same hash from a file, from the server or from the app. The host and the size are left out,
 * because not every format has them alike. Two equal visits within a second are one.
 */
const hashOf = (siteId: string, { at, method, target, status, agent }: Hit, ip: string | null) => createHash("sha256").update(JSON.stringify([siteId, at, method, target, status, agent, ip])).digest("base64url").slice(0, 22);

/** `known`: were there already. `limited`: over what a day may hold. `ahead`: a line is from the future; there only when so. */
export type Stored = { added: number; known: number; limited: number; verified: number; unverified: number; spoofed: number; ahead?: true } & Partial<Record<Skip, number>>;

/** Stores the lines of bots among these and drops the rest. `days`: those the log covers, also when no bot came; without them, those of the lines. Null: the site is gone. "no_lists": nobody could tell a real bot yet. */
export async function storeLines(siteId: string, { lines, ...given }: { lines: string[]; days?: string[]; until?: Date }, source: HitSource, now = new Date(), most = MOST): Promise<Stored | null | "no_lists"> {
  const [about] = await db.select().from(site).where(eq(site.id, siteId));
  if (!about) return null;
  const lists = await addressLists();
  if (!lists.size) return "no_lists";
  const [own, skipped] = [ownOf(about), {} as Partial<Record<Skip, number>>];
  const rows = new Map<string, typeof botHit.$inferInsert>();
  let bots = 0;
  // Asking for the day of every line is slow, and no zone changes its day inside a quarter of an hour.
  const quarters = new Set<number>();
  let newest = 0;
  for (const text of lines) {
    const line = parseLine(text);
    const found = line ? sift(line, own, now) : { covers: false, skip: "unreadable" as const };
    if (line && found.covers) {
      quarters.add(Math.floor(line.at / 900_000));
      newest = Math.max(newest, line.at);
    }
    if ("skip" in found) {
      skipped[found.skip] = (skipped[found.skip] ?? 0) + 1;
      continue;
    }
    bots++;
    const { hit } = found;
    // An app under Next.js sees no connection, only what the proxy in front of it passed on.
    const [at, seen] = [new Date(hit.at), visitorOf(source === "app" && !hit.ip ? { ...hit, ip: "127.0.0.1" } : hit)];
    const hash = hashOf(siteId, hit, seen);
    // WordPress is often told to copy the connection from the header, which a visitor can write. When the two name different
    // visitors, nobody knows which one came: no address is kept, so no later look at the lists confirms it either.
    const isDoubtful = source === "wordpress" && !!hit.forwarded && visitorOf({ ip: "127.0.0.1", forwarded: hit.forwarded }) !== seen;
    const ip = isDoubtful ? null : seen;
    // A server behind a proxy that is not on our list names another visitor than the connection: it cannot be told which one
    // came, so the name is never called false.
    const isOtherNamed = (hit.forwarded ?? "").split(",").some((one) => one.trim() && one.trim() !== ip);
    const said = judge({ bot: hit.bot, ip, at }, lists, now);
    rows.set(hash, { siteId, hash, at, receivedAt: now, host: hit.host, bot: hit.bot, kind: hit.kind, method: hit.method, path: hit.target, status: hit.status, bytes: hit.bytes, fromCache: hit.fromCache, userAgent: hit.agent, ip, isForwarded: isOtherNamed || visitorOf({ ...hit, forwarded: null }) !== ip, source, ...said, verdict: isOtherNamed && said.verdict === "spoofed" ? "unverified" : said.verdict });
  }
  const days = given.days ?? [...quarters].map((quarter) => dayIn(new Date(quarter * 900_000), about.timeZone));
  const until = given.until ?? new Date(newest);
  return db.transaction(async (tx) => {
    // Two files at once must not pass the limit together.
    const [still] = await tx.select({ id: site.id }).from(site).where(eq(site.id, siteId)).for("no key update");
    if (!still) return null;
    const there = rows.size ? await tx.select({ hash: botHit.hash }).from(botHit).where(and(eq(botHit.siteId, siteId), sql`${botHit.hash} = any(${sql.param([...rows.keys()])}::text[])`)) : [];
    for (const { hash } of there) rows.delete(hash);
    const dayOf = (at: Date) => at.toISOString().slice(0, 10);
    const touched = [...new Set([...rows.values()].map(({ at }) => dayOf(at)))];
    const utcDay = sql<string>`to_char(${botHit.at} at time zone 'UTC', 'YYYY-MM-DD')`;
    const ranges = touched.map((day) => sql`(${botHit.at} >= ${`${day}T00:00:00Z`}::timestamptz and ${botHit.at} < ${`${day}T00:00:00Z`}::timestamptz + interval '1 day')`);
    const limit = sql<keyof typeof MOST>`case when ${botHit.verdict} <> 'verified' then 'inDoubt' when ${botHit.isForwarded} then 'passedOn' else 'confirmed' end`;
    const held = ranges.length ? await tx.select({ day: utcDay, limit, count: sql<number>`count(*)::int` }).from(botHit).where(and(eq(botHit.siteId, siteId), sql`(${sql.join(ranges, sql` or `)})`)).groupBy(utcDay, limit) : [];
    const counted = new Map(held.map((one) => [`${one.day} ${one.limit}`, one.count]));
    const added = [...rows.values()].filter(({ verdict, isForwarded, at }) => {
      const limit = verdict !== "verified" ? "inDoubt" : isForwarded ? "passedOn" : "confirmed";
      const key = `${dayOf(at)} ${limit}`;
      const count = (counted.get(key) ?? 0) + 1;
      counted.set(key, count);
      return count <= most[limit];
    });
    for (let from = 0; from < added.length; from += ROWS_AT_ONCE) await tx.insert(botHit).values(added.slice(from, from + ROWS_AT_ONCE));
    const covered = [...new Set(days)].filter((day) => day >= dayOf(oldest(now)) && day <= dayOf(new Date(now.getTime() + 86_400_000)));
    if (covered.length) await tx.insert(logDay).values(covered.map((day) => ({ siteId, day, receivedAt: now }))).onConflictDoUpdate({ target: [logDay.siteId, logDay.day], set: { receivedAt: now } });
    if (covered.length || bots) {
      const lastSuccessAt = until < now ? until : now;
      // Files say what was, not that logs keep coming: the source stays as it is. Of a silent sender the time stays its last call.
      await tx.insert(siteSource).values({ siteId, kind: "logs", state: "not_connected", lastSuccessAt }).onConflictDoUpdate({ target: [siteSource.siteId, siteSource.kind], set: { lastSuccessAt: sql`case when ${siteSource.state} = 'needs_attention' then ${siteSource.lastSuccessAt} else greatest(${siteSource.lastSuccessAt}, excluded.last_success_at) end` } });
    }
    const verdicts = { verified: 0, unverified: 0, spoofed: 0 };
    for (const { verdict } of added) verdicts[verdict]++;
    return { added: added.length, known: bots - rows.size, limited: rows.size - added.length, ...verdicts, ...skipped, ...((skipped.future || newest > now.getTime() + CLOCK_MS) && { ahead: true as const }) };
  });
}

/** Deletes visits and days older than 24 months, and the addresses of those over 30 days old that nobody confirmed: they may be of people. */
export async function dropOldHits(now = new Date(), atOnce = 10_000) {
  for (;;) {
    const doubtful = db.select({ row: sql`ctid` }).from(botHit).where(and(ne(botHit.verdict, "verified"), isNotNull(botHit.ip), lt(botHit.receivedAt, new Date(now.getTime() - RECENT_MS)))).limit(atOnce);
    const { rowCount } = await db.update(botHit).set({ ip: null }).where(inArray(sql`ctid`, doubtful));
    if ((rowCount ?? 0) < atOnce) break;
  }
  const before = oldest(now);
  await db.delete(logAlive).where(lt(logAlive.hour, before));
  await db.delete(logDay).where(lt(logDay.day, before.toISOString().slice(0, 10)));
  for (;;) {
    const old = db.select({ row: sql`ctid` }).from(botHit).where(lt(botHit.at, before)).limit(atOnce);
    const { rowCount } = await db.delete(botHit).where(inArray(sql`ctid`, old));
    if ((rowCount ?? 0) < atOnce) return;
  }
}
