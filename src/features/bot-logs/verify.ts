import { and, eq, gt, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { botAddressList, botHit, type HitVerdict, logSource } from "@/platform/db/schema";
import { insideOf, isAddress } from "@/platform/net/net-guard";
import { hasName } from "@/platform/providers/bot-addresses";
import { BOTS } from "./bots";
import { markTest } from "./test-visit";

// A user agent is a claim. The address decides whether it is true, against what the owner of the bot publishes.

const DAY = 86_400_000;
/** An older list, or an older visit, cannot prove a bot false: owners add and leave addresses. */
export const FRESH_LIST_MS = 7 * DAY;
export const RECENT_MS = 30 * DAY;

const LOCAL = ["10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12", "192.168.0.0/16", "::1/128", "fc00::/7", "fe80::/10"];
/** cloudflare.com/ips, which rarely changes. */
const CLOUDFLARE = [
  "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22", "141.101.64.0/18", "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20", "197.234.240.0/22", "198.41.128.0/17", "162.158.0.0/15",
  "104.16.0.0/13", "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22", "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32", "2405:8100::/32", "2a06:98c0::/29", "2c0f:f248::/32",
];
/** Of a server that passes visits on, never of a bot. */
const isProxy = insideOf([...LOCAL, ...CLOUDFLARE]);
const valid = (text: string | null | undefined) => {
  const address = text?.trim().replace(/^::ffff:(?=\d+\.)/i, "") ?? "";
  return isAddress(address) && !address.includes("%") ? address : null;
};

/**
 * The address a visit came from. A visitor can write anything into the forwarded ones, except the last: the proxy added it.
 * So they count only when the connection itself came from a proxy, and are read from the end.
 */
export function visitorOf({ ip, forwarded }: { ip: string | null; forwarded: string | null }): string | null {
  const direct = valid(ip);
  if (!direct || !isProxy(direct)) return direct;
  return (forwarded ?? "").split(",").map(valid).findLast((one) => one !== null && !isProxy(one)) ?? direct;
}

export type Lists = Map<string, { holds: (address: string) => boolean; readAt: Date }>;
export async function addressLists(): Promise<Lists> {
  const rows = await db.select().from(botAddressList).where(isNotNull(botAddressList.ranges));
  return new Map(rows.map(({ name, ranges, readAt }) => [name, { holds: insideOf(ranges!), readAt: readAt! }]));
}

export function judge({ bot, ip, at }: { bot: string; ip: string | null; at: Date }, lists: Lists, now: Date): { verdict: HitVerdict; listAt: Date | null } {
  const { list: name, names } = BOTS.find(({ token }) => token === bot) ?? {};
  const list = name && lists.get(name);
  if (!list || !ip || isProxy(ip)) return { verdict: "unverified", listAt: null };
  if (list.holds(ip)) return { verdict: "verified", listAt: list.readAt };
  const canRefuse = !names && now.getTime() - list.readAt.getTime() < FRESH_LIST_MS && now.getTime() - at.getTime() < RECENT_MS;
  return { verdict: canRefuse ? "spoofed" : "unverified", listAt: list.readAt };
}

const AT_ONCE = 5000;
const recent = (now: Date) => gt(botHit.at, new Date(now.getTime() - RECENT_MS));

/** Judges the doubtful visits again, after new lists: an address may have been added after the visit. One older than 30 days can only become a real one. */
export async function judgeAgain(now = new Date()) {
  const lists = await addressLists();
  for (let last = { bot: "", ip: "0.0.0.0" }; ; ) {
    const pairs = await db
      .select({ bot: botHit.bot, ip: sql<string>`${botHit.ip}` })
      .from(botHit)
      .where(and(ne(botHit.verdict, "verified"), isNotNull(botHit.ip), or(gt(botHit.bot, last.bot), and(eq(botHit.bot, last.bot), sql`${botHit.ip} > ${last.ip}::inet`))))
      .groupBy(botHit.bot, botHit.ip)
      .orderBy(botHit.bot, botHit.ip)
      .limit(AT_ONCE);
    const known = pairs.map((pair) => ({ ...pair, ...judge({ ...pair, at: now }, lists, now) })).filter(({ listAt }) => listAt);
    if (known.length)
      await db.execute(sql`
        update bot_hit h set verdict = n.verdict, list_at = n.list_at
        from unnest(${sql.param(known.map(({ bot }) => bot))}::text[], ${sql.param(known.map(({ ip }) => ip))}::inet[], ${sql.param(known.map(({ verdict }) => verdict))}::text[], ${sql.param(known.map(({ listAt }) => listAt!.toISOString()))}::timestamptz[]) as n(bot, ip, verdict, list_at)
        where h.bot = n.bot and h.ip = n.ip and h.verdict <> 'verified' and h.verdict <> n.verdict and (n.verdict = 'verified' or (h.at > ${new Date(now.getTime() - RECENT_MS).toISOString()}::timestamptz and not (h.is_forwarded and n.verdict = 'spoofed')))`);
    const end = pairs.at(-1);
    if (!end || pairs.length < AT_ONCE) break;
    last = end;
  }
  // The visit a test waits for may be confirmed only now.
  for (const { siteId } of await db.select({ siteId: logSource.siteId }).from(logSource).where(isNotNull(logSource.testStartedAt))) await markTest(siteId);
}

const NAMES_AT_ONCE = 50;
/**
 * Asks for the names of addresses that a list left in doubt, a few at a time: those never asked first, and each site has its turn.
 * One without the right name is asked again after a day, then each time after as long as it has waited so far.
 */
export async function askNames(now = new Date(), ask = hasName) {
  for (const { token, names } of BOTS) {
    if (!names) continue;
    const doubtful = and(eq(botHit.bot, token), eq(botHit.verdict, "unverified"), isNotNull(botHit.ip), recent(now));
    const { rows } = await db.execute<{ ip: string }>(sql`
      with doubtful as (select ${botHit.siteId} as site_id, ${botHit.ip} as ip, max(${botHit.checkedAt}) as checked, min(${botHit.receivedAt}) as received from ${botHit} where ${doubtful} group by 1, 2),
      due as (select ip, checked, row_number() over (partition by site_id order by checked nulls first, ip) as turn from doubtful where checked is null or checked + greatest(interval '1 day', checked - received) < ${now.toISOString()}::timestamptz)
      select ip from due group by ip order by bool_or(checked is null) desc, min(turn), ip limit ${NAMES_AT_ONCE}`);
    const asked = await Promise.all(rows.map(async ({ ip }) => ({ ip, isReal: !isProxy(ip) && (await ask(ip, names)) })));
    for (const isReal of [true, false]) {
      const ips = asked.filter((one) => one.isReal === isReal).map(({ ip }) => ip);
      if (ips.length) await db.update(botHit).set({ checkedAt: now, ...(isReal && { verdict: "verified" as const, listAt: null }) }).where(and(doubtful, inArray(botHit.ip, ips)));
    }
  }
}
