import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { botAddressList, site, siteSource } from "@/platform/db/schema";
import { BotAddressError, LIST_NAMES, readList } from "@/platform/providers/bot-addresses";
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

/** Every five minutes: the lists, what they change, and the names of doubtful addresses. A site without logs gets the row that says so. */
export async function lookAfterLogs() {
  const without = await db.select({ siteId: site.id }).from(site).leftJoin(siteSource, and(eq(siteSource.siteId, site.id), eq(siteSource.kind, "logs"))).where(and(isNotNull(site.confirmedAt), isNull(siteSource.siteId)));
  if (without.length) await db.insert(siteSource).values(without.map(({ siteId }) => ({ siteId, kind: "logs" as const, state: "not_connected" as const }))).onConflictDoNothing();
  if (await readLists()) await judgeAgain();
  await askNames();
}
