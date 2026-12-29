import { randomBytes } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { addDays } from "@/lib/days";
import { db } from "@/platform/db/client";
import { botAddressList, botHit, type LiveSource, logDay, logSource, siteSource } from "@/platform/db/schema";
import { LIST_NAMES } from "@/platform/providers/bot-addresses";
import { startFakeBotAddresses } from "@/test/bot-addresses/server";
import { newSite } from "@/test/sites";
import { caddy, CHATGPT, GOOGLE, GPT, nginx, PERSON, type Visit } from "./fixtures";
import { takeBatch } from "./ingest";
import { parseLine, writeLine } from "./parse";
import { dropOldHits, storeLines } from "./store";
import { startTest, testOf } from "./test-visit";
import { askNames, judgeAgain } from "./verify";
import { botVisits, liveSource, logsOf, pageVisits, runsOf } from "./view";
import { lookAfterLogs, readLists } from "./worker";

const DAY = 86_400_000;
const FALSE_IP = "198.51.100.7";
let fake: Awaited<ReturnType<typeof startFakeBotAddresses>>;
beforeAll(async () => {
  fake = await startFakeBotAddresses();
});
beforeEach(async () => {
  vi.stubEnv("BOT_ADDRESSES_TEST_URL", fake.url);
  fake.control({ reset: true });
  await db.delete(botAddressList);
  await db.delete(botHit);
  await readLists();
});
afterAll(async () => {
  await fake.close();
  await db.$client.end();
});

// Noon of yesterday, where the site is too: no test is near the end of a day.
const today = new Date().toISOString().slice(0, 10);
const yesterday = addDays(today, -1);
const noon = (day: string, second = 0) => new Date(Date.parse(`${day}T12:00:00Z`) + second * 1000);
const site = () => newSite(`logi-${randomBytes(4).toString("hex")}.example`, { timeZone: "UTC", confirmedAt: new Date() });
const own = (visit: Visit & { behind?: string }) => writeLine(parseLine(nginx(visit, visit.behind && ` "${visit.behind}"`))!);
const give = (siteId: string, visits: Parameters<typeof own>[0][], days = [...new Set(visits.map(({ at }) => at.toISOString().slice(0, 10)))], more: { now?: Date; most?: { inDoubt: number; passedOn: number; confirmed: number } } = {}) => storeLines(siteId, { lines: visits.map(own), days, until: visits.at(-1)?.at ?? noon(yesterday) }, "upload", more.now, more.most);
const hits = (siteId: string) => db.select().from(botHit).where(eq(botHit.siteId, siteId)).orderBy(botHit.at, botHit.ip);

it("[F1.2] keeps the lines of bots with their verdict, and nothing of a person", async () => {
  const { id, host } = await site();
  const stored = await storeLines(id, { lines: [own({ at: noon(yesterday), path: "/cennik?klucz=1" }), own({ at: noon(yesterday, 1), ip: FALSE_IP }), own({ at: noon(yesterday, 2), agent: PERSON, ip: "203.0.113.9" }), caddy({ at: noon(yesterday), host: "example.pl" }), caddy({ at: noon(yesterday, 3), host: `www.${host}`, agent: "x Bytespider/1.0" }), "rubbish"], days: [yesterday, "1999-01-01", "2999-01-01"], until: noon(yesterday) }, "upload");
  expect(stored).toEqual({ added: 3, known: 0, limited: 0, verified: 1, unverified: 1, spoofed: 1, person: 1, elsewhere: 1, unreadable: 1 });
  expect(await hits(id)).toMatchObject([{ bot: "GPTBot", path: "/cennik", ip: "192.0.2.10", verdict: "verified", listAt: expect.any(Date), source: "upload", host: null, status: 200, bytes: 512, userAgent: GPT }, { ip: FALSE_IP, verdict: "spoofed" }, { bot: "Bytespider", verdict: "unverified", host, fromCache: false }]);
  expect(JSON.stringify(await hits(id))).not.toMatch(/203\.0\.113|klucz/);
  expect((await db.select().from(logDay).where(eq(logDay.siteId, id))).map(({ day }) => day)).toEqual([yesterday]);
  // Files are no connection, so stage three does not take them for one.
  expect(await db.select().from(siteSource).where(eq(siteSource.siteId, id))).toMatchObject([{ kind: "logs", state: "not_connected", lastSuccessAt: noon(yesterday) }]);
});

it("[F1.2] the same file twice adds nothing, a longer one only what is new, also in another format", async () => {
  const { id, host } = await site();
  const [first, second] = [{ at: noon(yesterday), path: "/a" }, { at: noon(yesterday, 60), path: "/b" }];
  expect(await give(id, [first, first])).toMatchObject({ added: 1, known: 1 });
  expect(await give(id, [first])).toMatchObject({ added: 0, known: 1 });
  const lines = [caddy({ ...first, host }), caddy({ ...second, host })];
  expect(await storeLines(id, { lines, days: [yesterday], until: second.at }, "server")).toMatchObject({ added: 1, known: 1 });
  // Two files at once.
  const third = Array.from({ length: 200 }, (_, i) => ({ at: noon(yesterday, 100 + i) }));
  const both = await Promise.all([give(id, third), give(id, third)]);
  expect(both.map((one) => (one as { added: number }).added).sort()).toEqual([0, 200]);
  // The same line of another website is another visit.
  expect(await give((await site()).id, [first])).toMatchObject({ added: 1 });
});

it("[W2.6] a false and a real visit in one second stay two", async () => {
  const { id } = await site();
  expect(await give(id, [{ at: noon(yesterday) }, { at: noon(yesterday), ip: FALSE_IP }])).toMatchObject({ added: 2, verified: 1, spoofed: 1 });
});

it("[W2.6] visits nobody confirmed are limited for a day, counting those already there, and confirmed ones have a limit of their own", async () => {
  const { id } = await site();
  const most = { inDoubt: 4, passedOn: 4, confirmed: 2 };
  const crowd = (from: number) => Array.from({ length: 3 }, (_, i) => ({ at: noon(yesterday, from + i), ip: FALSE_IP }));
  expect(await give(id, crowd(0), undefined, { most })).toMatchObject({ added: 3, limited: 0 });
  expect(await give(id, [...crowd(10), { at: noon(yesterday, 20) }, { at: noon(addDays(yesterday, -1)), ip: FALSE_IP }], undefined, { most })).toMatchObject({ added: 3, limited: 2, verified: 1 });
  expect(await give(id, [30, 31, 32].map((second) => ({ at: noon(yesterday, second) })), undefined, { most })).toMatchObject({ added: 1, limited: 2, verified: 1 });
});

it("[W2.6] an address that only a proxy passed on confirms a bot, but falls under a limit of its own that false names cannot fill", async () => {
  const { id } = await site();
  const passed = (from: number) => [0, 1, 2].map((i) => ({ at: noon(yesterday, from + i), ip: "172.18.0.2", behind: "192.0.2.10" }));
  const most = { inDoubt: 4, passedOn: 4, confirmed: 2 };
  const falseNames = Array.from({ length: 6 }, (_, i) => ({ at: noon(addDays(yesterday, -1), i), ip: FALSE_IP }));
  expect(await give(id, falseNames, undefined, { most })).toMatchObject({ added: 4, limited: 2 });
  expect(await give(id, passed(0).map((one) => ({ ...one, at: new Date(one.at.getTime() - 86_400_000) })), undefined, { most })).toMatchObject({ added: 3, limited: 0 });
  expect(await give(id, passed(0), undefined, { most })).toMatchObject({ added: 3, verified: 3, limited: 0 });
  expect(await give(id, [...passed(10), { at: noon(yesterday, 20) }], undefined, { most })).toMatchObject({ added: 2, verified: 2, limited: 2 });
  expect((await hits(id)).filter(({ at }) => at >= noon(yesterday)).map(({ ip, isForwarded }) => [ip, isForwarded])).toEqual([...Array(4).fill(["192.0.2.10", true]), ["192.0.2.10", false]]);
});

it("[W2.6] nothing is taken before there is any list, and nothing for a site that is gone", async () => {
  const { id } = await site();
  expect(await give(crypto.randomUUID(), [{ at: noon(yesterday) }])).toBeNull();
  await db.delete(botAddressList);
  expect(await give(id, [{ at: noon(yesterday) }])).toBe("no_lists");
});

it("[W2.6] the lists are read once a day, a failed one again after an hour, and the old one stays", async () => {
  expect(fake.asked).toEqual(LIST_NAMES);
  expect(await readLists()).toBe(false);
  expect(fake.asked).toHaveLength(LIST_NAMES.length);
  fake.control({ status: 503 });
  const later = (hours: number) => new Date(Date.now() + hours * 3_600_000);
  expect(await readLists(later(25))).toBe(false);
  const [kept] = await db.select().from(botAddressList);
  expect(kept).toMatchObject({ error: "provider_error", ranges: ["192.0.2.0/24", "2001:db8:b07::/48"] });
  expect(kept.readAt!.getTime()).toBeLessThan(kept.triedAt.getTime());
  fake.control({ reset: true });
  await readLists(later(25.5));
  expect(fake.asked).toHaveLength(0);
  await db.delete(botAddressList).where(eq(botAddressList.name, "mistral"));
  fake.control({ status: 503 });
  await readLists(later(25.5));
  await readLists(later(25.6));
  expect(fake.asked).toEqual(["mistral", "mistral"]);
  fake.control({ reset: true });
  expect(await readLists(later(26.5))).toBe(true);
});

it("[W2.6] a new list confirms a visit of any age, and calls none older than 30 days false", async () => {
  const { id } = await site();
  await give(id, [{ at: noon(yesterday), ip: FALSE_IP }, { at: noon(yesterday, 1), agent: "x Bytespider/1.0", ip: FALSE_IP }, { at: noon(addDays(today, -40)), ip: FALSE_IP }, { at: noon(addDays(today, -41)), ip: "203.0.113.7" }, { at: noon(yesterday, 2), ip: "203.0.113.7" }]);
  fake.control({ ranges: ["198.51.100.0/24"] });
  await readLists(new Date(Date.now() + DAY + 1000));
  await judgeAgain();
  expect((await hits(id)).map(({ bot, verdict }) => [bot, verdict])).toEqual([["GPTBot", "unverified"], ["GPTBot", "verified"], ["GPTBot", "verified"], ["Bytespider", "unverified"], ["GPTBot", "spoofed"]]);
});

it("[W2.6] an address outside the old list of Bing is confirmed by its name, asked once a day and 50 at a time", async () => {
  const { id } = await site();
  await give(id, Array.from({ length: 60 }, (_, i) => ({ at: noon(yesterday, i), ip: `198.51.100.${i + 1}`, agent: "x bingbot/2.0" })));
  const ask = vi.fn(async (ip: string) => ip.endsWith("1"));
  await askNames(new Date(), ask);
  expect(ask).toHaveBeenCalledTimes(50);
  await askNames(new Date(), ask);
  await askNames(new Date(), ask);
  expect(ask).toHaveBeenCalledTimes(60);
  expect((await hits(id)).filter(({ verdict }) => verdict === "verified").map(({ ip }) => ip).sort()).toEqual(["1", "11", "21", "31", "41", "51"].map((end) => `198.51.100.${end}`));
  const later = (days: number) => new Date(Date.now() + days * DAY + 10_000);
  await askNames(later(1), ask);
  await askNames(later(1), ask);
  expect(ask).toHaveBeenCalledTimes(60 + 54);
  // They have waited a day, then two.
  await askNames(later(2.5), ask);
  await askNames(later(2.5), ask);
  expect(ask).toHaveBeenCalledTimes(60 + 54 * 2);
  await askNames(later(4), ask);
  expect(ask).toHaveBeenCalledTimes(60 + 54 * 2);
});

it("[W2.6] each site has its turn when names are asked for, and an address never asked comes before the others", async () => {
  const [{ id: large }, { id: small }] = [await site(), await site()];
  const bing = (net: string, from: number, count: number) => Array.from({ length: count }, (_, i) => ({ at: noon(yesterday, from + i), ip: `${net}.${from + i}`, agent: "x bingbot/2.0" }));
  await give(large, bing("198.51.100", 1, 120));
  await give(small, bing("203.0.113", 1, 2));
  const ask = vi.fn(async (ip: string) => !ip);
  const asked = () => ask.mock.calls.splice(0).map(([ip]) => ip);
  await askNames(new Date(), ask);
  expect(asked()).toEqual(expect.arrayContaining(["203.0.113.1", "203.0.113.2"]));
  await give(small, bing("203.0.113", 3, 1));
  await askNames(new Date(Date.now() + 2 * DAY), ask);
  const next = asked();
  expect(next).toHaveLength(50);
  expect(next).toContain("203.0.113.3");
  expect(next).not.toContain("203.0.113.1");
});

it("[W2.6] the address of a visit that nobody confirmed is kept for 30 days, and the visit stays", async () => {
  const { id } = await site();
  await give(id, [{ at: noon(addDays(today, -40)) }, { at: noon(addDays(today, -40), 1), ip: FALSE_IP }, { at: noon(yesterday), ip: FALSE_IP }]);
  // Given today, however old: the addresses are kept, so that the lists can still confirm them.
  await dropOldHits();
  expect((await hits(id)).map(({ ip }) => ip)).toEqual(["192.0.2.10", FALSE_IP, FALSE_IP]);
  await dropOldHits(new Date(Date.now() + 31 * DAY));
  expect((await hits(id)).map(({ ip }) => ip)).toEqual(["192.0.2.10", null, null]);
  // The same file again finds it by its hash.
  expect(await give(id, [{ at: noon(addDays(today, -40), 1), ip: FALSE_IP }])).toMatchObject({ added: 0, known: 1 });
});

it("[F1.2] every confirmed site has a row of the logs, and visits are dropped after 24 months", async () => {
  const { id } = await site();
  await lookAfterLogs();
  expect(await db.select().from(siteSource).where(eq(siteSource.siteId, id))).toMatchObject([{ kind: "logs", state: "not_connected", lastSuccessAt: null }]);
  await give(id, [{ at: noon(yesterday) }, { at: noon(addDays(today, -400)) }]);
  await dropOldHits(new Date(Date.now() + 400 * DAY), 1);
  expect(await hits(id)).toHaveLength(1);
  expect(await db.select().from(logDay).where(eq(logDay.siteId, id))).toHaveLength(1);
});

it("[F9.3] the figures cover the last seven days of the logs, name the days without data and never make a zero", async () => {
  const { id } = await site();
  expect(await botVisits(id)).toBeNull();
  const last = addDays(today, -3);
  await give(
    id,
    [
      { at: noon(last), agent: CHATGPT, path: "/cennik/" }, { at: noon(last, 1), agent: GOOGLE, path: "/cennik" }, { at: noon(last, 2), agent: GOOGLE, path: "/stara", status: 404 }, { at: noon(last, 3), agent: GOOGLE, path: "/logo.png" },
      { at: noon(last, 7), agent: GOOGLE, path: "/cennik", status: 304 }, { at: noon(last, 8), agent: GOOGLE, path: "/cennik", status: 301 }, { at: noon(last, 9), agent: GOOGLE, path: "/cennik", status: 499 },
      { at: noon(last, 4), path: "/robots.txt" }, { at: noon(last, 5), path: "/cennik.md" }, { at: noon(last, 6), ip: FALSE_IP, path: "/cennik" }, { at: noon(addDays(last, -8)), agent: CHATGPT },
    ],
    [last, addDays(last, -1), addDays(last, -8)],
  );
  const data = (await botVisits(id, "bot_search_visits"))!;
  const sums = (part: typeof data.week) => ["bot_live_visits", "bot_search_visits", "bot_training_visits", "bot_errors", "bot_redirects", "bot_hung_up", "bot_unconfirmed", "bot_spoofed", "asked"].map((name) => part.sum(name as "asked"));
  expect(sums(data.week)).toEqual([1, 2, 0, 1, 1, 1, 0, 1, 6]);
  expect(sums(data.before)).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 1]);
  expect([data.week.days, data.before.days]).toEqual([2, 1]);
  expect(data.missing).toEqual([{ from: addDays(last, -7), to: addDays(last, -2) }]);
  expect(data.quiet).toEqual([{ from: addDays(last, -1), to: addDays(last, -1) }]);
  expect(data.charts.map(({ days }) => days.length)).toEqual([2, 1, 0]);
  expect(data.charts[1].days).toEqual([{ day: last, value: 2 }]);
  expect(data.routes.map(({ path, opened, errors, redirects, hungUp }) => [path, opened, errors, redirects, hungUp])).toEqual([["/cennik", 2, 0, 1, 1], ["/", 1, 0, 0, 0], ["/cennik/", 1, 0, 0, 0], ["/stara", 0, 1, 0, 0]]);
  expect((["bot_pages", "bot_requests", "bot_robots", "bot_llms", "bot_markdown", "bot_cached"] as const).map((name) => data.month.sum(name))).toEqual([4, 10, 1, 0, 1, 0]);
  expect(data.rows.map(({ path, status }) => [path, status])).toEqual([["/cennik", 304], ["/cennik", 200]]);
  expect((await botVisits(id, "bot_pages"))!.rows).toHaveLength(4);
  expect(data.bots.map(({ bot, verified, spoofed }) => [bot, verified, spoofed])).toEqual([["Googlebot", 6, 0], ["ChatGPT-User", 2, 0], ["GPTBot", 2, 1]]);
  expect(data).toMatchObject({ isDoubtful: false, lists: { stale: [] } });
  expect((await pageVisits(id, "/cennik"))!.bots).toMatchObject([{ bot: "Googlebot", opened: 2, errors: 0, redirects: 1, hungUp: 1, status: 499 }, { bot: "ChatGPT-User", opened: 1, status: 200 }]);
  expect((await pageVisits(id, "/"))!.bots).toMatchObject([{ bot: "ChatGPT-User", opened: 1 }]);
});

it("[F9.3] a log in which nobody was confirmed says so, and a week with a changed clock keeps its days", async () => {
  const { id } = await newSite(`logi-${randomBytes(4).toString("hex")}.example`, { timeZone: "Europe/Warsaw" });
  await give(id, [{ at: noon(yesterday), ip: "172.68.1.1" }]);
  expect(await botVisits(id)).toMatchObject({ isDoubtful: true, bots: [{ bot: "GPTBot", verified: 0, unverified: 1, spoofed: 0, last: null }] });
  expect(runsOf(["2026-10-24", "2026-10-25", "2026-10-26", "2026-10-28"])).toEqual([{ from: "2026-10-24", to: "2026-10-26" }, { from: "2026-10-28", to: "2026-10-28" }]);
});

it("[W2.6] the database refuses a verdict or a kind it does not know", async () => {
  const { id } = await site();
  await give(id, [{ at: noon(yesterday) }]);
  await expect(db.execute(sql`update bot_hit set verdict = 'sure' where site_id = ${id}`)).rejects.toThrow();
});

it("[W2.6] a name is not called false when the server names another visitor than the connection, then or later", async () => {
  const { id } = await site();
  await give(id, [{ at: noon(yesterday), ip: "151.101.1.1", behind: "192.0.2.10" }]);
  expect((await hits(id)).map(({ verdict }) => verdict)).toEqual(["unverified"]);
  await judgeAgain();
  expect((await hits(id)).map(({ verdict }) => verdict)).toEqual(["unverified"]);
});

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const after = (from: Date, ms: number) => new Date(from.getTime() + ms);
/** A site whose server or app sends its logs. `call`: one batch, with a log written just now. */
async function live(kind: LiveSource = "server", timeZone = "UTC") {
  const { id } = await newSite(`logi-${randomBytes(4).toString("hex")}.example`, { timeZone, confirmedAt: new Date() });
  const tokenHash = randomBytes(32).toString("hex");
  await db.insert(logSource).values({ siteId: id, kind, tokenHash });
  const call = (now: Date, visits: Visit[] = [], writtenAt: Date | null = now) => takeBatch({ siteId: id, kind, tokenHash }, Buffer.from(visits.map(own).join("\n")), now, kind === "server" ? { writtenAt, backlogBytes: 0 } : undefined);
  return { id, call };
}

it("[F9.3] the source of the logs is connected while its sender calls, says when it fell silent, and is not connected without one", async () => {
  const { id, call } = await live();
  const state = async (now: Date) => {
    await lookAfterLogs(now);
    return (await db.select().from(siteSource).where(eq(siteSource.siteId, id)))[0];
  };
  const called = noon(yesterday);
  // It never called.
  expect(await state(called)).toMatchObject({ state: "not_connected", lastSuccessAt: null, lastErrorCode: null });
  await call(called);
  expect(await state(after(called, 3 * HOUR))).toMatchObject({ state: "connected", lastSuccessAt: called, lastErrorCode: null });
  const late = after(called, 3 * HOUR + MINUTE);
  expect(await state(late)).toMatchObject({ state: "needs_attention", lastSuccessAt: called, lastErrorCode: "logs_silent" });
  expect((await liveSource(id, late))!.silentSince).toEqual(called);
  // A file with newer visits is no call of the sender.
  await storeLines(id, { lines: [own({ at: after(called, HOUR), agent: GPT })] }, "upload", late);
  expect(await state(late)).toMatchObject({ lastSuccessAt: called });
  await call(late);
  expect(await state(late)).toMatchObject({ state: "connected", lastSuccessAt: late, lastErrorCode: null });
  expect((await liveSource(id, late))!.silentSince).toBeNull();
  await db.delete(logSource).where(eq(logSource.siteId, id));
  expect(await state(late)).toMatchObject({ state: "not_connected", lastSuccessAt: late, lastErrorCode: null });
});

it("[F9.3] a day on which the sender was alive counts without a bot, and one with a gap or a log nobody writes stays no data", async () => {
  // Midnight in Warsaw in winter.
  const start = new Date("2026-12-09T23:00:00Z");
  const day = async ({ id, call }: Awaited<ReturnType<typeof live>>, hours: number, writtenAt?: Date) => {
    for (let hour = 0; hour < hours; hour++) await call(after(start, hour * HOUR), [], writtenAt);
    return logsOf(id);
  };
  const whole = await live("server", "Europe/Warsaw");
  expect(await day(whole, 20)).toBeNull();
  expect(await day(whole, 21)).toMatchObject({ from: "2026-12-10", to: "2026-12-10", count: 1, last: null });
  const data = (await botVisits(whole.id))!;
  expect([data.week.days, data.week.sum("bot_search_visits"), data.quiet]).toEqual([1, 0, [{ from: "2026-12-10", to: "2026-12-10" }]]);
  expect(await day(await live("server", "Europe/Warsaw"), 24, after(start, 2 * HOUR))).not.toBeNull();
  expect(await day(await live("server", "Europe/Warsaw"), 24, after(start, -25 * HOUR))).toBeNull();
  expect(await day(await live("app", "Europe/Warsaw"), 21)).not.toBeNull();
});

it("[W2.6] says that the clock of a server is ahead until it no longer is, and that a day was full", async () => {
  const { id, call } = await live();
  const now = noon(yesterday);
  const flags = async () => (({ clockAheadAt, limitedAt }) => [clockAheadAt, limitedAt])((await liveSource(id, now))!);
  await call(now, [{ at: after(now, 5 * MINUTE) }]);
  expect(await flags()).toEqual([null, null]);
  await call(now, [{ at: after(now, 6 * MINUTE) }]);
  expect(await flags()).toEqual([now, null]);
  // A sign of life says nothing of the clock.
  await call(after(now, MINUTE));
  expect(await flags()).toEqual([now, null]);
  await call(after(now, 10 * MINUTE), [{ at: after(now, 9 * MINUTE) }]);
  expect(await flags()).toEqual([null, null]);
  // So far ahead that the line is not even taken.
  await call(now, [{ at: after(now, 2 * DAY) }]);
  expect(await flags()).toEqual([now, null]);
  await db.execute(sql`insert into bot_hit (site_id, hash, at, bot, kind, method, path, user_agent, source, verdict) select ${id}::uuid, 'full-' || n, ${now.toISOString()}::timestamptz, 'GPTBot', 'page', 'GET', '/', 'GPTBot/1.4', 'server', 'spoofed' from generate_series(1, 20000) n`);
  await call(now, [{ at: now, ip: FALSE_IP }]);
  expect(await flags()).toEqual([null, now]);
});

it("[X.6] the first confirmed visit of ChatGPT proves the connection and is no live visit; the ones after it are", async () => {
  const { id, call } = await live();
  const began = noon(yesterday);
  const visit = (minutes: number, more: Partial<Visit> = {}) => ({ at: after(began, minutes * MINUTE), agent: CHATGPT, ...more });
  expect(await testOf(id, began)).toEqual({ state: "none" });
  await call(began, [visit(-30)]);
  expect(await startTest(id, began)).toBe(true);
  // Before the test, sent late; of another bot; of a stranger.
  await call(after(began, MINUTE), [visit(-20), visit(1, { agent: GPT }), visit(1, { ip: FALSE_IP })]);
  expect(await testOf(id, after(began, MINUTE))).toEqual({ state: "pending", since: began });
  // A redirect comes with its page: the page is the visit.
  await call(after(began, 3 * MINUTE), [visit(2, { path: "/stara", status: 301 }), visit(2, { path: "/cennik" })]);
  await call(after(began, 5 * MINUTE), [visit(4, { path: "/kontakt" })]);
  expect(await testOf(id, after(began, DAY))).toEqual({ state: "arrived", at: visit(2).at, path: "/cennik", status: 200 });
  expect((await hits(id)).filter(({ isTest }) => isTest)).toMatchObject([{ path: "/cennik" }]);
  // Two before the test and one after its visit.
  expect((await botVisits(id))!.week.sum("bot_live_visits")).toBe(3);
  // A new test waits for a new visit.
  const again = after(began, HOUR);
  await startTest(id, again);
  expect(await testOf(id, again)).toEqual({ state: "pending", since: again });
});

it("[X.6] after 15 minutes the test says what did not arrive", async () => {
  const began = noon(yesterday);
  const end = after(began, 15 * MINUTE);
  const waiting = async () => {
    const one = await live();
    await one.call(after(began, -MINUTE));
    await startTest(one.id, began);
    return one;
  };
  const silent = await waiting();
  expect(await testOf(silent.id, after(end, -1))).toMatchObject({ state: "pending" });
  expect(await testOf(silent.id, end)).toEqual({ state: "missing", reason: "silent" });
  const nothing = await waiting();
  await nothing.call(after(began, MINUTE));
  // Too late to be the visit that was asked for.
  await nothing.call(after(end, MINUTE), [{ at: end, agent: CHATGPT }]);
  expect(await testOf(nothing.id, after(end, MINUTE))).toEqual({ state: "missing", reason: "nothing" });
  const unverified = await waiting();
  await unverified.call(after(began, MINUTE), [{ at: began, agent: CHATGPT, ip: "172.68.1.1" }]);
  expect(await testOf(unverified.id, end)).toEqual({ state: "missing", reason: "unverified" });
  expect(await startTest((await site()).id)).toBe(false);
});

it("[X.6] the page that comes in a later batch than its redirect is the test visit, and is no live visit", async () => {
  const { id, call } = await live();
  const began = noon(yesterday);
  await startTest(id, began);
  await call(after(began, MINUTE), [{ at: after(began, MINUTE), agent: CHATGPT, path: "/", status: 301 }]);
  await call(after(began, 2 * MINUTE), [{ at: after(began, MINUTE), agent: CHATGPT, path: "/pl" }]);
  expect(await testOf(id, after(began, 2 * MINUTE))).toMatchObject({ state: "arrived", path: "/pl", status: 200 });
  expect((await hits(id)).filter(({ isTest }) => isTest).map(({ path }) => path).sort()).toEqual(["/", "/pl"]);
  expect((await botVisits(id))!.week.sum("bot_live_visits")).toBe(0);
});

it("[X.6] a visit of the test that is confirmed later, or brought later by its sender, still passes it and is no live visit", async () => {
  const began = noon(yesterday);
  const late = await live();
  await startTest(late.id, began);
  // The sender was away, and brings afterwards what was made while the test waited.
  await late.call(after(began, 40 * MINUTE), [{ at: after(began, 3 * MINUTE), agent: CHATGPT }]);
  expect(await testOf(late.id, after(began, 40 * MINUTE))).toMatchObject({ state: "arrived", at: after(began, 3 * MINUTE) });

  const doubted = await live();
  await startTest(doubted.id, began);
  await doubted.call(after(began, MINUTE), [{ at: began, agent: CHATGPT, ip: FALSE_IP }]);
  expect(await testOf(doubted.id, after(began, DAY))).toEqual({ state: "missing", reason: "unverified" });
  fake.control({ ranges: ["192.0.2.0/24", "198.51.100.0/24"] });
  await readLists(new Date(Date.now() + DAY + 1000));
  await judgeAgain();
  expect(await testOf(doubted.id, after(began, DAY))).toMatchObject({ state: "arrived" });
  expect((await botVisits(doubted.id))!.week.sum("bot_live_visits")).toBe(0);
});

it("[F9.3] [X.6] a script beside a log nobody writes is not said to work, and an app that was quiet is not blamed", async () => {
  const began = noon(yesterday);
  const end = after(began, 15 * MINUTE);
  const { id, call } = await live();
  await call(after(began, -MINUTE), [], after(began, -5 * DAY));
  await lookAfterLogs(began);
  expect((await db.select().from(siteSource).where(eq(siteSource.siteId, id)))[0]).toMatchObject({ state: "needs_attention", lastErrorCode: "logs_stale" });
  await startTest(id, began);
  await call(after(began, MINUTE), [], after(began, -5 * DAY));
  expect(await testOf(id, end)).toEqual({ state: "missing", reason: "stale" });

  const app = await live("app");
  await app.call(after(began, -2 * HOUR));
  await startTest(app.id, began);
  expect(await testOf(app.id, end)).toEqual({ state: "missing", reason: "quiet" });
  expect(await testOf(app.id, after(began, DAY))).toEqual({ state: "missing", reason: "silent" });
});

it("[F9.3] a day whose visits of bots were all thrown away is no day without a bot", async () => {
  // Midnight in UTC. The last call comes after the sender was alive for a whole day.
  const start = new Date(`${addDays(yesterday, -1)}T00:00:00Z`);
  const lost = async (first: Visit | string) => {
    const { id, call } = await live();
    const { tokenHash } = (await db.select().from(logSource).where(eq(logSource.siteId, id)))[0];
    if (typeof first === "string") await takeBatch({ siteId: id, kind: "server", tokenHash }, Buffer.from(first), start, { writtenAt: start, backlogBytes: 0 });
    else await call(start, [first]);
    for (let hour = 1; hour < 24; hour++) await call(after(start, hour * HOUR));
    return logsOf(id);
  };
  expect(await lost({ at: after(start, 2 * DAY), agent: GPT })).toBeNull();
  expect(await lost("this is no line of a log")).toBeNull();
});

it("[F1.2] [F9.5] an address that a visitor of WordPress wrote is not taken for the one it came from", async () => {
  const { id, host } = await newSite(`wp-${crypto.randomUUID().slice(0, 8)}.example`, { timeZone: "UTC", confirmedAt: new Date() });
  const line = (path: string, ip: string, forwarded: string) => ["b1", new Date(Date.now() - HOUR).toISOString(), host, ip, forwarded, "GET", path, "200", "-", "-", GPT].join("\t");
  const [bot, person] = ["192.0.2.10", "203.0.113.9"];
  const lines = [
    // The website copies the beginning of the header into the connection; its proxy added the end.
    line("/skopiowany", bot, `${bot}, ${person}`),
    line("/z-portem", bot, `${bot}, ${person}:4444`),
    // The same with a header so long that its beginning was cut.
    line("/uciety", bot, person),
    // No proxy at all: the visitor wrote the whole header.
    line("/bez-proxy", person, `${person}, ${bot}`),
    line("/przez-proxy", bot, bot),
    line("/wprost", bot, "-"),
  ];
  await storeLines(id, { lines }, "wordpress");
  await judgeAgain();
  const found = await db.select({ path: botHit.path, verdict: botHit.verdict }).from(botHit).where(eq(botHit.siteId, id));
  expect(Object.fromEntries(found.map(({ path, verdict }) => [path, verdict]))).toEqual({ "/skopiowany": "unverified", "/z-portem": "unverified", "/uciety": "unverified", "/bez-proxy": "unverified", "/przez-proxy": "verified", "/wprost": "verified" });
});
