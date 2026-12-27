import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { randomBytes, randomUUID } from "node:crypto";
import { createServer, type RequestListener, type Server } from "node:http";
import { stripTypeScriptTypes } from "node:module";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { eq } from "drizzle-orm";
import { type NextFetchEvent, NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { botAddressList, botHit, logAlive, logSource, session, site as siteTable, siteSource, user } from "@/platform/db/schema";
import { newMember, newSite } from "@/test/sites";
import { startTestAction } from "./actions/test";
import { makeTokenAction, revokeTokenAction } from "./actions/token";
import { GPT, nginx, PERSON } from "./fixtures";
import { makeToken, sourceOf, takeBatch } from "./ingest";
import { parseLine, writeLine } from "./parse";
import { receiveLogs } from "./receive";
import { nextSnippet, nodeSnippet, TOKEN_NAME } from "./snippets";
import { dropOldHits } from "./store";
import { botVisits, liveSource, logsOf } from "./view";

const web = vi.hoisted(() => ({ member: null as { user: { id: string; role: string }; session: { id: string } } | null }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/platform/auth/session", () => ({
  requireAdmin: async () => {
    if (web.member?.user.role !== "admin") throw new Error("not an admin");
    return web.member;
  },
  requireMember: async () => web.member,
  signedIn: ({ user: { id }, session: { id: sessionId } }: NonNullable<typeof web.member>) => ({ id, sessionId }),
}));

const FALSE_IP = "198.51.100.7";
const servers: Server[] = [];
beforeAll(async () => {
  await db.delete(botAddressList);
  await db.insert(botAddressList).values({ name: "gptbot", ranges: ["192.0.2.0/24"], readAt: new Date(), triedAt: new Date() });
});
beforeEach(() => signIn());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});
afterAll(() => db.$client.end());

async function signIn(role: "admin" | "member" = "admin") {
  const [id, sessionId] = [await newMember(), randomUUID()];
  await db.update(user).set({ role }).where(eq(user.id, id));
  await db.insert(session).values({ id: sessionId, token: randomUUID(), userId: id, expiresAt: new Date(Date.now() + 3_600_000), updatedAt: new Date() });
  web.member = { user: { id, role }, session: { id: sessionId } };
  return { id, sessionId };
}
const site = () => newSite(`logi-${randomBytes(4).toString("hex")}.example`, { timeZone: "UTC", confirmedAt: new Date() });
const makeAppToken = (siteId: string) => makeTokenAction(siteId, "app");
async function withToken() {
  const found = await site();
  const made = await makeTokenAction(found.id, "app");
  if (!made.ok) throw new Error(made.error);
  return { ...found, token: made.token };
}
const ask = (token: string | null, body: RequestInit["body"] = "", signal?: AbortSignal) => receiveLogs(new Request("http://localhost:3004/api/ingest/logs", { method: "POST", body, signal, headers: token === null ? {} : { authorization: `Bearer ${token}` }, ...(body instanceof ReadableStream && { duplex: "half" }) }));
const send = async (...given: Parameters<typeof ask>) => {
  const response = await ask(...given);
  expect(await response.text()).toBe("");
  return response.status;
};
/** An hour ago, so that no clock is ahead. */
/** One base for the whole file: two lines of the same second stay equal when the clock moves on. */
const HOUR_AGO = Math.floor(Date.now() / 1000) * 1000 - 3_600_000;
const at = (second = 0) => new Date(HOUR_AGO + second * 1000);
const line = (second = 0, more: Partial<Parameters<typeof nginx>[0]> = {}) => nginx({ at: at(second), ...more });
const hits = (siteId: string) => db.select().from(botHit).where(eq(botHit.siteId, siteId)).orderBy(botHit.at, botHit.path);

it("[F1.2] takes lines of bots with the token of the site, as text and as gzip, once each, and drops a line of a person", async () => {
  const { id, token, host } = await withToken();
  const person = line(2, { agent: PERSON, ip: "203.0.113.9", path: "/konto" });
  expect(await send(token, [line(0, { path: "/cennik?klucz=1" }), person, line(1, { ip: FALSE_IP }), ""].join("\n"))).toBe(204);
  expect(await send(token, gzipSync(`${line(0, { path: "/cennik" })}\r\n${line(3)}\n`))).toBe(204);
  expect(await hits(id)).toMatchObject([{ path: "/cennik", verdict: "verified", source: "app" }, { verdict: "spoofed" }, { path: "/", verdict: "verified" }]);
  expect(JSON.stringify(await hits(id))).not.toMatch(/203\.0\.113|klucz|konto/);
  // Another host is somebody else's visit: no line of this site came.
  expect(await logsOf(id)).toMatchObject({ from: at().toISOString().slice(0, 10), last: { bot: "GPTBot" } });
  const other = await withToken();
  expect(await send(other.token, writeLine({ ...parseLine(line())!, host }))).toBe(204);
  expect(await liveSource(other.id)).toMatchObject({ heartbeatAt: expect.any(Date), lineAt: null });
  expect(await logsOf(other.id)).toBeNull();
});

it("[F1.2] marks the visits with what the token is for, and notes the time of the newest one", async () => {
  const { id } = await site();
  const made = await makeTokenAction(id, "server");
  expect(await makeTokenAction(id, "upload" as "app")).toEqual({ ok: false, error: "site_gone" });
  expect(await send((made as { token: string }).token, line())).toBe(204);
  expect(await hits(id)).toMatchObject([{ source: "server" }]);
  const [row] = await db.select().from(siteSource).where(eq(siteSource.siteId, id));
  expect(row).toMatchObject({ kind: "logs", lastSuccessAt: (await hits(id))[0].at });
});

it("[F9.3] an empty batch is a sign of life and no line, kept once an hour and for 24 months", async () => {
  const { id, token } = await withToken();
  expect(await liveSource(id)).toMatchObject({ heartbeatAt: null, lineAt: null });
  for (const body of ["", "\n", gzipSync("")]) expect(await send(token, body)).toBe(204);
  expect(await liveSource(id)).toMatchObject({ heartbeatAt: expect.any(Date), lineAt: null });
  expect(await logsOf(id)).toBeNull();
  const sender = (await sourceOf(`Bearer ${token}`))!;
  await takeBatch(sender, Buffer.from(""), new Date("2024-01-05T10:59:00Z"));
  await takeBatch(sender, Buffer.from(""), new Date("2024-01-05T10:01:00Z"));
  const hours = () => db.select({ hour: logAlive.hour }).from(logAlive).where(eq(logAlive.siteId, id)).orderBy(logAlive.hour);
  const kept = await hours();
  expect(kept[0]).toEqual({ hour: new Date("2024-01-05T10:00:00Z") });
  await dropOldHits();
  expect(await hours()).toEqual(kept.slice(1));
});

it("[F9.3] keeps what the sender says of its log, only when it says it, and forgets it with the token", async () => {
  const { id, token } = await withToken();
  const say = (headers: Record<string, string>) => receiveLogs(new Request("http://localhost:3004/api/ingest/logs", { method: "POST", headers: { authorization: `Bearer ${token}`, ...headers } }));
  const state = async () => (({ writtenAt, backlogBytes }) => [writtenAt && Math.round((Date.now() - writtenAt.getTime()) / 60_000), backlogBytes])((await liveSource(id))!);
  expect(await state()).toEqual([null, null]);
  await say({ "x-log-age": "120", "x-log-backlog": "5000000000" });
  expect(await state()).toEqual([2, 5_000_000_000]);
  // A batch says nothing of the log, and rubbish is no word either.
  for (const headers of [{}, { "x-log-age": "7" }, { "x-log-age": "7", "x-log-backlog": "-1" }] as Record<string, string>[]) expect((await say(headers)).status).toBe(204);
  expect(await state()).toEqual([2, 5_000_000_000]);
  // The log is gone.
  for (const age of ["unknown", "99999999999999"]) {
    await say({ "x-log-age": age, "x-log-backlog": "0" });
    expect(await state()).toEqual([null, 0]);
  }
  await makeTokenAction(id, "server");
  expect(await state()).toEqual([null, null]);
});

it("[W2.6] refuses who has no token, a wrong one, one that was replaced or revoked, and one whose site is gone", async () => {
  const { id, token } = await withToken();
  for (const wrong of [null, "", "x", `${token}x`, randomBytes(32).toString("base64url")]) expect(await send(wrong, line())).toBe(401);
  expect((await receiveLogs(new Request("http://localhost:3004/api/ingest/logs", { method: "POST", headers: { authorization: `Basic ${token}` } }))).status).toBe(401);
  const sender = (await sourceOf(`Bearer ${token}`))!;
  expect(await send(token)).toBe(204);

  const next = await makeTokenAction(id, "app");
  expect(next.ok && next.token).not.toBe(token);
  // Nothing is known of the new one yet.
  expect(await liveSource(id)).toMatchObject({ heartbeatAt: null, lineAt: null });
  expect(await send(token, line())).toBe(401);
  // It was replaced while its batch was on the way.
  expect(await takeBatch(sender, Buffer.from(line()))).toBe("ended");
  const second = (next as { token: string }).token;
  expect(await send(second)).toBe(204);

  expect(await revokeTokenAction(id)).toEqual({ ok: true });
  expect(await send(second, line())).toBe(401);
  expect(await liveSource(id)).toBeNull();
  expect(await hits(id)).toEqual([]);

  const gone = await withToken();
  await db.delete(siteTable).where(eq(siteTable.id, gone.id));
  expect(await send(gone.token, line())).toBe(401);
});

it("[W2.6] only an admin makes and withdraws a token, and only its hash is stored", async () => {
  const { id, token } = await withToken();
  expect(token).toMatch(/^[\w-]{43}$/);
  const [stored] = await db.select().from(logSource).where(eq(logSource.siteId, id));
  expect(stored.tokenHash).toMatch(/^[\da-f]{64}$/);
  expect(JSON.stringify(stored)).not.toContain(token);
  expect(await makeTokenAction(randomUUID(), "app")).toEqual({ ok: false, error: "site_gone" });
  for (const act of [makeAppToken, revokeTokenAction]) expect(await act("x")).toEqual({ ok: false, error: "site_gone" });
  // The role is asked again in the transaction, not only on the way in.
  const by = await signIn("member");
  for (const act of [makeAppToken, revokeTokenAction]) await expect(act(id)).rejects.toThrow("not an admin");
  web.member!.user.role = "admin";
  for (const act of [makeAppToken, revokeTokenAction]) expect(await act(id)).toEqual({ ok: false, error: "unauthorized" });
  expect(await makeToken(id, "app", by)).toEqual({ ok: false, error: "unauthorized" });
  expect(await send(token)).toBe(204);
  await signIn();
  for (let i = 0; i < 20; i++) await revokeTokenAction(randomUUID());
  for (const act of [makeAppToken, revokeTokenAction]) expect(await act(id)).toEqual({ ok: false, error: "rate_limited" });
});

it("[X.6] any member starts the test visit of a site that has a sender, and a new token knows nothing of it", async () => {
  const { id } = await withToken();
  for (const wrong of ["x", randomUUID(), (await site()).id]) expect(await startTestAction(wrong)).toEqual({ ok: false, error: "site_gone" });
  await signIn("member");
  expect(await startTestAction(id)).toEqual({ ok: true });
  expect(await liveSource(id)).toMatchObject({ testStartedAt: expect.any(Date) });
  for (let i = 0; i < 19; i++) await startTestAction(randomUUID());
  expect(await startTestAction(id)).toEqual({ ok: false, error: "rate_limited" });
  await signIn();
  await makeTokenAction(id, "app");
  expect(await liveSource(id)).toMatchObject({ testStartedAt: null });
});

it("[W2.6] holds a batch to its size, packed and unpacked, to its number of lines, and a line to its length", async () => {
  const { id, token } = await withToken();
  expect(await send(token, Buffer.alloc(5 * 1024 * 1024 + 1, "x"))).toBe(413);
  expect(await send(token, gzipSync(Buffer.alloc(50 * 1024 * 1024 + 1, "x")))).toBe(413);
  expect(await send(token, "x\n".repeat(50_001))).toBe(413);
  // Also of nothing but ends of lines, with a visit behind them.
  expect(await send(token, `${"\n".repeat(60_000)}${line()}`)).toBe(413);
  expect(await liveSource(id)).toMatchObject({ heartbeatAt: null, lineAt: null });
  expect(await send(token, `${line(0, { path: `/${"x".repeat(17_000)}` })}\n${line(1)}`)).toBe(204);
  expect(await hits(id)).toMatchObject([{ path: "/" }]);
  // A full batch goes in, in parts.
  expect(await send(token, gzipSync(`${Array.from({ length: 49_999 }, (_, i) => line(2, { agent: PERSON, path: `/${i}` })).join("\n")}\n${line(9)}\n`))).toBe(204);
  expect(await hits(id)).toHaveLength(2);
});

it("[W2.6] says when nothing of a batch could be read, and never why in words", async () => {
  const { token } = await withToken();
  expect(await send(token, "rubbish\n{}")).toBe(400);
  expect(await send(token, Buffer.from([0x1f, 0x8b, 1, 2, 3]))).toBe(400);
  expect(await send(token, `rubbish\n${line()}`)).toBe(204);
});

it("[W2.6] asks to come back when there is no list of addresses yet, and notes that the sender works", async () => {
  const { id, token } = await withToken();
  const lists = await db.delete(botAddressList).returning();
  try {
    const response = await ask(token, line());
    expect([response.status, response.headers.get("retry-after")]).toEqual([503, "10"]);
    expect(await liveSource(id)).toMatchObject({ heartbeatAt: expect.any(Date), lineAt: null });
  } finally {
    await db.insert(botAddressList).values(lists);
  }
  expect(await send(token, line())).toBe(204);
});

it("[W2.6] holds a token to 600 batches a minute, two at once and all sites to four", async () => {
  const [{ token }, other] = [await withToken(), await withToken()];
  const open: ReadableStreamDefaultController[] = [];
  // Asked for its first piece only once the handler reads it.
  const slow = (of: string) => ask(of, new ReadableStream({ pull: (controller) => void open.push(controller) }, { highWaterMark: 0 }));
  const held = [slow(token), slow(token)];
  await vi.waitFor(() => expect(open).toHaveLength(2));
  const third = await ask(token);
  expect([third.status, third.headers.get("retry-after")]).toEqual([429, "5"]);
  held.push(slow(other.token), slow(other.token));
  await vi.waitFor(() => expect(open).toHaveLength(4));
  expect(await send((await withToken()).token)).toBe(429);
  for (const controller of open) controller.close();
  expect((await Promise.all(held)).map(({ status }) => status)).toEqual([204, 204, 204, 204]);
  expect(await send(token)).toBe(204);
  let refused: Response | undefined;
  for (let i = 0; i < 600 && !refused; i++) refused = await ask(token).then((response) => (response.status === 429 ? response : undefined));
  expect(Number(refused!.headers.get("retry-after"))).toBeGreaterThan(5);
  expect(await send(other.token)).toBe(204);
});

async function listen(listener: RequestListener) {
  const server = createServer(listener);
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}
/** The real handler behind a server, with what came to it. */
async function echolot() {
  const [bodies, statuses] = [[] as string[], [] as number[]];
  const { url } = await listen(async (request, response) => {
    const body = Buffer.concat(await Array.fromAsync(request));
    const { status } = await receiveLogs(new Request(`http://localhost:3004${request.url}`, { method: request.method, headers: request.headers as Record<string, string>, body }));
    bodies.push(body.toString());
    statuses.push(status);
    response.writeHead(status).end();
  });
  return { url: `${url}/api/ingest/logs`, bodies, statuses };
}
const load = (code: string) => import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(code).toString("base64")}#${randomUUID()}`);

it("[F1.2] the code for a Node.js app sends visits of bots to this address and nothing of a person, waits for nothing and lets no error out", async () => {
  const { id, token, host } = await withToken();
  const there = await echolot();
  vi.stubEnv(TOKEN_NAME, token);
  vi.useFakeTimers({ toFake: ["setInterval"] });
  const app = await listen((request, response) => {
    if (request.url === "/slow") return void request.once("close", () => response.destroy());
    response.writeHead(request.url === "/stara" ? 404 : 200).end("ok");
  });
  (await load(nodeSnippet(there.url))).reportBots(app.server);
  // The first sign of life comes before any visit.
  await vi.waitFor(() => expect(there.statuses).toEqual([204]));
  expect(await liveSource(id)).toMatchObject({ heartbeatAt: expect.any(Date), lineAt: null });

  const visit = (path: string, agent: string, ip: string, signal?: AbortSignal) => fetch(`${app.url}${path}`, { signal, headers: { "user-agent": agent, "x-forwarded-for": ip, "x-forwarded-host": `www.${host}` } });
  expect(await (await visit("/cennik?klucz=1&utm_source=chatgpt.com", GPT, "192.0.2.10")).text()).toBe("ok");
  await visit("/stara", GPT, "192.0.2.10");
  await visit("/", GPT, FALSE_IP);
  await visit("/konto", PERSON, "203.0.113.9");
  await visit("/slow", GPT, "192.0.2.10", AbortSignal.timeout(200)).catch(() => {});
  await new Promise((done) => setTimeout(done, 200));
  expect(there.bodies).toEqual([""]);
  vi.advanceTimersByTime(60_000);
  await vi.waitFor(() => expect(there.statuses).toEqual([204, 204]));
  expect(there.bodies[1].split("\n")).toHaveLength(4);
  expect(there.bodies.join()).not.toMatch(/klucz|konto|203\.0\.113|Macintosh/);
  const found = (await hits(id)).map(({ path, status, verdict, source, host: from }) => [path, status, verdict, source, from]);
  expect(found).toHaveLength(4);
  expect(found).toEqual(expect.arrayContaining([["/cennik?utm_source=chatgpt.com", 200, "verified", "app", host], ["/stara", 404, "verified", "app", host], ["/", 200, "spoofed", "app", host], ["/slow", 499, "verified", "app", host]]));

  // What could not be taken goes with the next batch.
  const lists = await db.delete(botAddressList).returning();
  await visit("/pozniej", GPT, "192.0.2.10");
  await vi.waitFor(() => {
    vi.advanceTimersByTime(60_000);
    expect(there.statuses).toContain(503);
  });
  await db.insert(botAddressList).values(lists);
  await vi.waitFor(async () => {
    vi.advanceTimersByTime(60_000);
    expect((await hits(id)).map(({ path }) => path)).toContain("/pozniej");
  }, { timeout: 5000 });
});

it("[F1.2] the code for a Node.js app does nothing without a token, and an app works on when Echolot does not answer", async () => {
  const there = await echolot();
  const app = await listen((_, response) => void response.end("ok"));
  vi.stubEnv(TOKEN_NAME, "");
  (await load(nodeSnippet(there.url))).reportBots(app.server);
  vi.stubEnv(TOKEN_NAME, "a\nb");
  (await load(nodeSnippet("http://127.0.0.1:9/api/ingest/logs"))).reportBots(app.server);
  expect(await (await fetch(app.url, { headers: { "user-agent": GPT } })).text()).toBe("ok");
  await new Promise((done) => setTimeout(done, 100));
  expect(there.bodies).toEqual([]);
});

it("[F1.2] the code for Next.js sends visits of bots without a status, and a visit of a person only as a sign of life", async () => {
  const { id, token, host } = await withToken();
  const there = await echolot();
  vi.stubEnv(TOKEN_NAME, token);
  const { proxy, config } = await load(stripTypeScriptTypes(nextSnippet(there.url)));
  const work: Promise<unknown>[] = [];
  const event = { waitUntil: (one: Promise<unknown>) => void work.push(one) } as unknown as NextFetchEvent;
  const visit = (path: string, agent: string, from: Record<string, string>) => proxy(new NextRequest(`http://localhost:3000${path}`, { headers: { host, "user-agent": agent, ...from } }), event);

  expect(visit("/konto?a=1", PERSON, { "x-forwarded-for": "203.0.113.9" })).toBeUndefined();
  expect(there.bodies).toEqual([]);
  await Promise.all(work.splice(0));
  expect(there.bodies).toEqual([""]);
  visit("/konto", PERSON, { "x-forwarded-for": "203.0.113.9" });
  expect(work).toEqual([]);

  visit("/cennik?klucz=1", GPT, { "x-forwarded-for": "192.0.2.10" });
  visit("/oferta", GPT, { "x-forwarded-for": `192.0.2.10, ${FALSE_IP}` });
  // Behind Cloudflare a proxy may pass on only Cloudflare's address.
  visit("/kontakt", GPT, { "x-forwarded-for": "173.245.48.5", "cf-connecting-ip": "192.0.2.10" });
  visit("/falszywy", GPT, { "x-forwarded-for": FALSE_IP });
  await Promise.all(work.splice(0));
  expect(there.statuses).toEqual([204, 204]);
  const found = (await hits(id)).map(({ path, status, verdict, isForwarded }) => [path, status, verdict, isForwarded]);
  expect(found.sort()).toEqual([["/cennik", null, "verified", true], ["/falszywy", null, "spoofed", true], ["/kontakt", null, "unverified", true], ["/oferta", null, "unverified", true]]);
  // Nobody knows whether the pages opened: that is no error and no page that did not open.
  const seen = (await botVisits(id))!;
  expect([seen.month.sum("asked"), seen.month.sum("unanswered"), seen.month.sum("bot_pages"), seen.quiet]).toEqual([1, 1, 0, []]);
  expect(seen.routes[0]).toMatchObject({ opened: 0, errors: 0, unanswered: 1 });
  const runsFor = (url: string, headers?: Record<string, string>) => unstable_doesMiddlewareMatch({ config, url, headers });
  expect([runsFor("/robots.txt"), runsFor("/_next/static/a.js")]).toEqual([true, false]);
  // An upload stays whole.
  expect([runsFor("/upload", { "content-length": "26214400" }), runsFor("/upload", { "transfer-encoding": "chunked" })]).toEqual([false, false]);
});
