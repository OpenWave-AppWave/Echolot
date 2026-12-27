import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { botAddressList, logSource, site, siteSource } from "@/platform/db/schema";
import { BotAddressError, LIST_NAMES, readList } from "@/platform/providers/bot-addresses";
import { isLogStale, silentSince } from "./silence";
import { askNames, judgeAgain } from "./verify";

const HOUR = 3_600_000;
/** After how many hours a list is read again. One that never came holds back its bots, so it is tried each time. */
const pause = ({ error, readAt }: typeof botAddressList.$inferSelect) => (!readAt ? 0 : error ? 1 : 24);

/** Reads the lists that were not read for a day, a failed one sooner. Says whether any came. */
export async function readLists(now = new Date()): Promise<boolean> {
  const known = new Map((await db.select().from(botAddressList)).map((one) => [one.name, one]));
  let came = false;
  for (const name of LIST_NAMES) {
    const before = known.get(name);
    if (before && now.getTime() - before.triedAt.getTime() < pause(before) * HOUR) continue;
    try {
      const values = { ranges: await readList(name), readAt: now, triedAt: now, error: null };
      await db.insert(botAddressList).values({ name, ...values }).onConflictDoUpdate({ target: botAddressList.name, set: values });
      came = true;
    } catch (error) {
      if (!(error instanceof BotAddressError)) throw error;
      const values = { triedAt: now, error: error.message };
      await db.insert(botAddressList).values({ name, ...values }).onConflictDoUpdate({ target: botAddressList.name, set: values });
    }
  }
  return came;
}

/** Whether the logs keep coming. Files say what was, so a site that only gave files is not connected. */
async function setStates(now: Date) {
  const rows = await db.select({ siteId: siteSource.siteId, state: siteSource.state, code: siteSource.lastErrorCode, kind: logSource.kind, heartbeatAt: logSource.heartbeatAt, writtenAt: logSource.writtenAt }).from(siteSource).leftJoin(logSource, eq(logSource.siteId, siteSource.siteId)).where(eq(siteSource.kind, "logs"));
  for (const { siteId, kind, heartbeatAt, writtenAt, ...was } of rows) {
    const isSilent = kind !== null && silentSince({ kind, heartbeatAt }, now) !== null;
    const isStale = kind !== null && !!heartbeatAt && !isSilent && isLogStale({ kind, writtenAt }, now);
    const state = !heartbeatAt ? "not_connected" : isSilent || isStale ? "needs_attention" : "connected";
    const code = isSilent ? "logs_silent" : isStale ? "logs_stale" : null;
    if (!heartbeatAt && was.state === state && was.code === code) continue;
    await db.update(siteSource).set({ state, lastErrorCode: code, ...(heartbeatAt && { lastSuccessAt: isSilent ? heartbeatAt : isStale ? (writtenAt ?? undefined) : sql`greatest(${siteSource.lastSuccessAt}, ${heartbeatAt.toISOString()}::timestamptz)` }) }).where(and(eq(siteSource.siteId, siteId), eq(siteSource.kind, "logs")));
  }
}

/** Every five minutes: the state of each sender, the lists, what they change, and the names of doubtful addresses. A site without logs gets the row that says so. */
export async function lookAfterLogs(now = new Date()) {
  const without = await db.select({ siteId: site.id }).from(site).leftJoin(siteSource, and(eq(siteSource.siteId, site.id), eq(siteSource.kind, "logs"))).where(and(isNotNull(site.confirmedAt), isNull(siteSource.siteId)));
  if (without.length) await db.insert(siteSource).values(without.map(({ siteId }) => ({ siteId, kind: "logs" as const, state: "not_connected" as const }))).onConflictDoNothing();
  await setStates(now);
  if (await readLists()) await judgeAgain();
  await askNames();
}
