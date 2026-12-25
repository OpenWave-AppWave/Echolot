import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../messages/en.json";
import { createLink, findLink, finishLink } from "@/platform/auth/connect-link";
import { db } from "@/platform/db/client";
import { bingCrawl, bingRow, bingSource, googleSource, runPlan, session, siteSource, user } from "@/platform/db/schema";
import { type FakeSite, startFakeBing } from "@/test/bing/server";
import { newMember, newSite } from "@/test/sites";
import { connectBingAction, connectBingByLinkAction, disconnectBingAction } from "./actions/connect";
import { BingByLink, BingCard } from "./ui/bing-card";

const web = vi.hoisted(() => ({ ip: "", member: null as { user: { id: string; role: string }; session: { id: string } } | null }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": web.ip }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), unstable_rethrow: () => {} }));
vi.mock("@/platform/auth/session", () => ({
  requireAdmin: async () => {
    if (!web.member) throw new Error("not signed in");
    return web.member;
  },
  signedIn: ({ user: { id }, session: { id: sessionId } }: NonNullable<typeof web.member>) => ({ id, sessionId }),
}));
const words = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
vi.mock("next-intl/server", () => ({ getTranslations: async (namespace?: "bing") => createTranslator({ ...words, namespace }), getFormatter: async () => createFormatter(words), getLocale: async () => "en" }));

const KEY = "invented-bing-key";
const CLOSED = { ok: false, error: "link_closed" };
let fake: Awaited<ReturnType<typeof startFakeBing>>;
beforeAll(async () => {
  fake = await startFakeBing();
});
beforeEach(() => {
  vi.stubEnv("BING_TEST_URL", fake.url);
  fake.control({ reset: true });
  web.ip = `10.0.${randomBytes(2).join(".")}`;
  web.member = null;
});
afterAll(async () => {
  await fake.close();
  await db.$client.end();
});

async function signIn(role: "admin" | "member" = "admin") {
  const [id, sessionId] = [await newMember(), randomUUID()];
  await db.update(user).set({ role }).where(eq(user.id, id));
  await db.insert(session).values({ id: sessionId, token: randomUUID(), userId: id, expiresAt: new Date(Date.now() + 3_600_000), updatedAt: new Date() });
  web.member = { user: { id, role }, session: { id: sessionId } };
  return { id, sessionId };
}
/** A site that answers with www, and what the key sees: the same with other addresses, and always somebody else's website. */
async function site(...sees: ((host: string) => FakeSite)[]) {
  const host = `kowalski-${randomBytes(4).toString("hex")}.example`;
  const { id } = await newSite(host, { displayUrl: `https://www.${host}/` });
  fake.control({ keys: { [KEY]: [...sees.map((one) => one(host)), { url: "https://studio.example/", verified: true }] } });
  return { id, host };
}
const exact = (host: string): FakeSite => ({ url: `https://www.${host}/`, verified: true });
const bare = (host: string): FakeSite => ({ url: `https://${host}/`, verified: true });
const plain = (host: string): FakeSite => ({ url: `http://www.${host}/`, verified: true });
const kept = async (siteId: string) => ({ source: (await db.select().from(bingSource).where(eq(bingSource.siteId, siteId)))[0], state: (await db.select().from(siteSource).where(eq(siteSource.siteId, siteId))).find(({ kind }) => kind === "bing")?.state });
async function html(screen: ReactNode) {
  const stream = await renderToReadableStream(createElement(NextIntlClientProvider, words as unknown as Parameters<typeof NextIntlClientProvider>[0], screen));
  await stream.allReady;
  return new Response(stream).text();
}

it("[F1.2] a pasted key connects the verified website at once, is kept sealed, and a reading is planned", async () => {
  const by = await signIn();
  const { id, host } = await site(bare, exact);
  expect(await connectBingAction(id, { key: ` ${KEY} ` })).toEqual({ ok: true });
  const { source, state } = await kept(id);
  expect(state).toBe("connected");
  expect(source).toMatchObject({ siteUrl: `https://www.${host}/`, confirmedBy: by.id });
  expect(source.sealedKey).not.toContain(KEY);
  expect(await db.select({ kind: runPlan.kind }).from(runPlan).where(eq(runPlan.siteId, id))).toEqual([{ kind: "bing" }]);
  const card = await html(await BingCard({ siteId: id, admin: true }));
  expect(card).toContain(`https://www.${host}/`);
  for (const secret of [KEY, source.sealedKey!, "studio.example"]) expect(card).not.toContain(secret);
  // Nothing of the key is anywhere in the database.
  const { rows } = await db.$client.query<{ name: string }>("select format('%I.%I', table_schema, table_name) as name from information_schema.tables where table_schema in ('public', 'pgboss') and table_type = 'BASE TABLE'");
  expect(rows.map(({ name }) => name)).toContain("public.bing_source");
  for (const { name } of rows) expect((await db.$client.query(`select 1 from ${name} t where t::text like $1`, [`%${KEY}%`])).rowCount, name).toBe(0);
});

it("[F1.2] a website verified under another address is offered, never chosen by the app", async () => {
  await signIn();
  const { id, host } = await site(bare, plain);
  expect(await connectBingAction(id, { key: KEY })).toEqual({ ok: true, variants: [{ url: `https://${host}/`, matches: false }, { url: `http://www.${host}/`, matches: false }] });
  expect(await kept(id)).toEqual({ source: undefined, state: undefined });
  // An address the key does not see for this site is not taken from the browser.
  expect(await connectBingAction(id, { key: KEY, chosen: "https://studio.example/" })).toMatchObject({ ok: true, variants: [{}, {}] });
  expect(await connectBingAction(id, { key: KEY, chosen: `https://${host}/` })).toEqual({ ok: true });
  expect((await kept(id)).source.siteUrl).toBe(`https://${host}/`);
  expect(await html(await BingCard({ siteId: id, admin: true }))).toContain(en.bing.mismatch.slice(0, 40));
});

it.each([
  { what: "without rights to the site", sees: [], error: "bing_site_missing" },
  { what: "to a site that is not verified", sees: [(host: string) => ({ ...exact(host), verified: false })], error: "bing_site_unverified" },
  { what: "that Bing refuses", sees: [exact], error: "bing_key_refused", key: "made-anew" },
  { what: "in no form of a key", sees: [exact], error: "bing_key_refused", key: "with a space" },
])("[F1.2] a key $what connects nothing and is not kept", async ({ sees, error, key = KEY }) => {
  await signIn();
  const { id } = await site(...sees);
  expect(await connectBingAction(id, { key })).toEqual({ ok: false, error });
  expect(await kept(id)).toEqual({ source: undefined, state: undefined });
});

it("[F1.2] only an admin connects and disconnects, asked again when it is stored", async () => {
  await expect(connectBingAction(randomUUID(), { key: KEY })).rejects.toThrow("not signed in");
  await signIn("member");
  const { id } = await site(exact);
  expect(await connectBingAction(id, { key: KEY })).toEqual({ ok: false, error: "unauthorized" });
  await signIn();
  await connectBingAction(id, { key: KEY });
  await signIn("member");
  expect(await disconnectBingAction(id)).toEqual({ ok: false, error: "unauthorized" });
  expect((await kept(id)).state).toBe("connected");
});

it("[F1.2] disconnecting deletes the key and keeps the data; another address of the website starts from nothing", async () => {
  await signIn();
  const { id, host } = await site(exact, bare);
  await connectBingAction(id, { key: KEY });
  await db.insert(bingRow).values({ siteId: id, grain: "query", day: "2026-12-07", key: "naprawa", clicks: 1, impressions: 5 });
  await db.insert(bingCrawl).values({ siteId: id, day: "2026-12-07", crawled: 5 });
  const rows = async () => (await db.select().from(bingRow).where(eq(bingRow.siteId, id))).length + (await db.select().from(bingCrawl).where(eq(bingCrawl.siteId, id))).length;
  expect(await disconnectBingAction(id)).toEqual({ ok: true });
  expect(await kept(id)).toMatchObject({ source: { sealedKey: null, confirmedAt: null }, state: "not_connected" });
  await connectBingAction(id, { key: KEY });
  expect(await rows()).toBe(2);
  expect(await connectBingAction(id, { key: KEY, chosen: `https://${host}/` })).toEqual({ ok: true });
  expect(await rows()).toBe(0);
});

it("[F1.2] whoever holds the connect link connects Bing once, and cannot replace what works", async () => {
  const by = await signIn();
  const { id, host } = await site(exact);
  const made = await createLink(by, id);
  if (!made.ok) throw new Error(made.error);
  web.member = null;
  const link = await findLink(made.token);
  if (link.state !== "open") throw new Error(link.state);
  const page = await html(await BingByLink({ token: made.token, isNext: true }));
  expect(page).toContain(en.bing.key);
  expect(await finishLink(link, true)).toBe(false);
  expect(await connectBingByLinkAction(made.token, { key: KEY })).toEqual({ ok: true });
  expect((await kept(id)).source).toMatchObject({ siteUrl: `https://www.${host}/`, confirmedBy: null });
  // Google is still open for them, and they may say that this was all.
  expect((await findLink(made.token)).state).toBe("open");
  expect(await connectBingByLinkAction(made.token, { key: KEY })).toEqual(CLOSED);
  expect(await finishLink(link, true)).toBe(true);
  expect(await connectBingByLinkAction(made.token, { key: KEY })).toEqual(CLOSED);
  expect(await connectBingByLinkAction("x", { key: KEY })).toEqual(CLOSED);
});

it("[F1.2] Bing as the last source uses the link up; disconnecting what came through a link ends an open one", async () => {
  const by = await signIn();
  const { id, host } = await site(exact);
  const linkTo = async () => {
    const made = await createLink(by, id);
    if (!made.ok) throw new Error(made.error);
    return made.token;
  };
  const open = await linkTo();
  await connectBingByLinkAction(open, { key: KEY });
  await disconnectBingAction(id);
  expect(await findLink(open)).toEqual({ state: "revoked" });
  for (const [kind, property] of [["gsc", `sc-domain:${host}`], ["ga4", "properties/111"]] as const) {
    await db.insert(googleSource).values({ siteId: id, kind, property, confirmedAt: new Date(), confirmedBy: by.id });
    await db.insert(siteSource).values({ siteId: id, kind, state: "connected" });
  }
  const last = await linkTo();
  expect(await connectBingByLinkAction(last, { key: KEY })).toEqual({ ok: true });
  expect(await findLink(last)).toEqual({ state: "used" });
});

it("[F1.2] a link never moves Bing to another address, and only an admin's link carries it", async () => {
  const by = await signIn();
  const { id, host } = await site(exact);
  await db.insert(bingSource).values({ siteId: id, siteUrl: `http://${host}/` });
  const made = await createLink(by, id);
  if (!made.ok) throw new Error(made.error);
  web.member = null;
  expect(await connectBingByLinkAction(made.token, { key: KEY })).toEqual({ ok: false, error: "bing_other_address" });
  expect((await kept(id)).source).toMatchObject({ siteUrl: `http://${host}/`, sealedKey: null });
  await db.update(user).set({ role: "member" }).where(eq(user.id, by.id));
  expect(await connectBingByLinkAction(made.token, { key: KEY })).toEqual(CLOSED);
});
