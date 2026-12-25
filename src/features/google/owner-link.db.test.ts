import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../messages/en.json";
import { db } from "@/platform/db/client";
import { bingSource, connectLink, googleGrant, googleSource, session, siteSource, user } from "@/platform/db/schema";
import { ACCOUNTS, FAKE_CLIENT, startFakeGoogle, STUDIO } from "@/test/google/server";
import { newMember, newSite } from "@/test/sites";
import { checkSite, chooseProperty, disconnect, signedInAccount, skip, watchGoogle } from "./access";
import { checkByLinkAction, chooseByLinkAction, createLinkAction, finishByLinkAction, revokeLinkAction, signInByLinkAction } from "./actions/owner-link";
import { finishLinkConsent, LINK_CONSENT_COOKIE, startConsent } from "./oauth";
import { findLink } from "@/platform/auth/connect-link";
import { OwnerPage } from "./ui/owner-page";

const web = vi.hoisted(() => ({ ip: "", member: null as { user: { id: string }; session: { id: string } } | null, cookies: new Map<string, string>() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": web.ip }), cookies: async () => ({ set: (name: string, value: string) => web.cookies.set(name, value), get: () => undefined }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/", unstable_rethrow: () => {} }));
vi.mock("@/platform/auth/session", () => ({
  requireMember: async () => {
    if (!web.member) throw new Error("not signed in");
    return web.member;
  },
  memberOrNull: async () => web.member,
  getSession: async () => null,
  signedIn: ({ user, session: { id } }: NonNullable<typeof web.member>) => ({ id: user.id, sessionId: id }),
}));
const words = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
vi.mock("next-intl/server", () => ({ getTranslations: async (namespace?: "ownerLink") => createTranslator({ ...words, namespace }), getFormatter: async () => createFormatter(words), getLocale: async () => "en" }));

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const KEY = JSON.stringify({ type: "service_account", client_email: "echolot@example.iam.gserviceaccount.com", private_key: privateKey });
const CLOSED = { ok: false, error: "link_closed" };

let fake: Awaited<ReturnType<typeof startFakeGoogle>>;
beforeAll(async () => {
  fake = await startFakeGoogle();
});
beforeEach(() => {
  vi.stubEnv("GOOGLE_TEST_URL", fake.url);
  vi.stubEnv("GOOGLE_SERVICE_ACCOUNT", KEY);
  vi.stubEnv("GOOGLE_OAUTH_CLIENT_ID", FAKE_CLIENT.id);
  vi.stubEnv("GOOGLE_OAUTH_CLIENT_SECRET", FAKE_CLIENT.secret);
  fake.control({ reset: true });
  web.ip = `10.0.${randomBytes(2).join(".")}`;
  web.member = null;
  web.cookies.clear();
});
afterAll(async () => {
  await fake.close();
  await db.$client.end();
});

async function site() {
  const host = `kowalski-${randomBytes(4).toString("hex")}.example`;
  const { id } = await newSite(host, { displayUrl: `https://www.${host}/` });
  return { id, host, access: { sites: [`sc-domain:${host}`], properties: [{ ...ACCOUNTS["owner@example.com"].properties[0], uri: `https://www.${host}` }] } };
}
/** Somebody of the team makes a link; from then on nobody is signed in. */
async function linkTo(siteId: string) {
  const [by_, sessionId] = [{ id: await newMember(), role: "admin" as const }, randomUUID()];
  // Only an admin's link carries Bing.
  await db.update(user).set({ role: "admin" }).where(eq(user.id, by_.id));
  await db.insert(session).values({ id: sessionId, token: randomUUID(), userId: by_.id, expiresAt: new Date(Date.now() + 3_600_000), updatedAt: new Date() });
  web.member = { user: by_, session: { id: sessionId } };
  const made = await createLinkAction(siteId);
  if (!made.ok) throw new Error(made.error);
  const by = web.member;
  web.member = null;
  const token = made.url.split("/").at(-1)!;
  const link = await findLink(token);
  if (link.state !== "open") throw new Error(link.state);
  return { token, by, id: link.id };
}
const rows = async (siteId: string) => ({
  sources: await db.select().from(googleSource).where(eq(googleSource.siteId, siteId)).orderBy(googleSource.kind),
  states: Object.fromEntries((await db.select().from(siteSource).where(eq(siteSource.siteId, siteId))).map(({ kind, state }) => [kind, state])),
  grants: await db.select().from(googleGrant).where(eq(googleGrant.siteId, siteId)),
});
const links = (siteId: string) => db.select().from(connectLink).where(eq(connectLink.siteId, siteId)).orderBy(connectLink.createdAt);
const gsc = (host: string) => [{ kind: "gsc", property: `sc-domain:${host}` }];
async function html(token: string) {
  const stream = await renderToReadableStream(createElement(NextIntlClientProvider, words as unknown as Parameters<typeof NextIntlClientProvider>[0], await OwnerPage({ token, bing: () => null })));
  await stream.allReady;
  return new Response(stream).text();
}
/** Bing is connected already: Google is all that is left to do. */
async function withBing(siteId: string) {
  await db.insert(bingSource).values({ siteId, siteUrl: "https://www.kowalski.example/", sealedKey: "sealed", confirmedAt: new Date(), confirmedBy: await newMember() });
  await db.insert(siteSource).values({ siteId, kind: "bing", state: "connected" });
}
/** Goes to the fake consent screen, picks an account and comes back, as a browser without a session. */
async function signIn(token: string, account: string) {
  const started = await signInByLinkAction(token);
  if (!started.ok) throw new Error(started.error);
  const screen = await (await fetch(started.url)).text();
  const href = [...screen.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].find(([, , label]) => label === account)![1].replaceAll("&amp;", "&");
  return { url: started.url, back: new URL(href), cookie: web.cookies.get(LINK_CONSENT_COOKIE)! };
}
const comeBack = (back: URL, cookie?: string) => finishLinkConsent(cookie, back.searchParams);

it("[K.3] a link is made by somebody signed in, kept as a hash, works for 7 days, and a new one ends the one before", async () => {
  const { id } = await site();
  await expect(createLinkAction(id)).rejects.toThrow("not signed in");
  await expect(revokeLinkAction(id)).rejects.toThrow("not signed in");
  web.member = { user: { id: await newMember() }, session: { id: "ended" } };
  expect(await createLinkAction(id)).toEqual({ ok: false, error: "unauthorized" });
  const first = await linkTo(id);
  const [kept] = await links(id);
  expect(first.token).toMatch(/^[\w-]{43}$/);
  expect(JSON.stringify(kept)).not.toContain(first.token);
  expect(kept.expiresAt.getTime() - Date.now()).toBeGreaterThan(6.99 * 86_400_000);
  expect(kept.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(7 * 86_400_000);
  await linkTo(id);
  expect(await findLink(first.token)).toEqual({ state: "revoked" });
  // Two at once leave one that is open.
  web.member = first.by;
  await Promise.all([createLinkAction(id), createLinkAction(id)]);
  expect((await links(id)).filter(({ revokedAt }) => !revokedAt)).toHaveLength(1);
});

it.each(["used", "revoked", "expired", "unknown"] as const)("[K.3] a link that is %s says so, says nothing of the site and does nothing", async (state) => {
  const { id, host, access } = await site();
  const link = await linkTo(id);
  const past = new Date(Date.now() - 1000);
  if (state !== "unknown") await db.update(connectLink).set({ used: { usedAt: past }, revoked: { revokedAt: past }, expired: { expiresAt: past } }[state]).where(eq(connectLink.id, link.id));
  const token = state === "unknown" ? randomBytes(32).toString("base64url") : link.token;
  fake.control({ service: access });
  const [before, asked] = [await rows(id), fake.asked.length];
  expect(await checkByLinkAction(token)).toEqual(CLOSED);
  expect(await chooseByLinkAction(token, gsc(host))).toEqual(CLOSED);
  expect(await signInByLinkAction(token)).toEqual(CLOSED);
  expect(await finishByLinkAction(token)).toEqual(CLOSED);
  // A step that began while the link was open does not write once it has ended.
  expect(await chooseProperty(id, "gsc", { property: `sc-domain:${host}` }, { link: state === "unknown" ? randomUUID() : link.id })).toEqual(CLOSED);
  expect(await rows(id)).toEqual(before);
  expect(fake.asked.length).toBeLessThanOrEqual(asked + 3);
  const page = await html(token);
  expect(page).toContain(en.ownerLink.closed[state].title);
  for (const secret of [host, id, "echolot@example"]) expect(page).not.toContain(secret);
});

it("[K.3] a closed link asks Google nothing", async () => {
  const { id, host } = await site();
  const { token } = await linkTo(id);
  await db.update(connectLink).set({ revokedAt: new Date() }).where(eq(connectLink.siteId, id));
  const asked = fake.asked.length;
  for (const step of [checkByLinkAction(token), chooseByLinkAction(token, gsc(host)), signInByLinkAction(token), finishByLinkAction(token)]) await step;
  expect(fake.asked.length).toBe(asked);
});

it("[K.3] the owner adds the address and connects both; with Bing connected too the link is used up by that, not by opening it", async () => {
  const { id, host, access } = await site();
  // The team went on without the data meanwhile: its step does not come back before something is connected.
  await skip(id);
  const { token } = await linkTo(id);
  const [before, asked] = [await rows(id), fake.asked.length];
  const page = await html(token);
  expect(await html(token)).toContain(host);
  expect(page).toContain("echolot@example.iam.gserviceaccount.com");
  expect(page).not.toContain(id);
  expect(await rows(id)).toEqual(before);
  expect(fake.asked.length).toBe(asked);

  expect(await checkByLinkAction(token)).toEqual({ ok: true });
  fake.control({ service: { sites: [...access.sites, ...STUDIO.sites], properties: [...access.properties, ...STUDIO.properties] } });
  expect(await checkByLinkAction(token)).toEqual({ ok: true });
  expect((await rows(id)).states).toEqual({ gsc: "skipped", ga4: "skipped" });
  const found = await html(token);
  expect(found).toContain("Serwis Kowalski (111)");
  expect(found).not.toMatch(/studio/i);

  // A property of another site reads as one that does not exist.
  const refused = { ok: false, error: "google_property_unseen" };
  expect(await chooseByLinkAction(token, [{ kind: "ga4", property: "properties/222" }])).toEqual(refused);
  expect(await chooseByLinkAction(token, [{ kind: "ga4", property: "properties/999999" }])).toEqual(refused);
  expect(await chooseByLinkAction(token, [{ kind: "ga4", number: "222" }])).toEqual(refused);
  expect(await chooseByLinkAction(token, gsc("studio.example"))).toEqual({ ok: false, error: "google_property_elsewhere" });
  expect((await rows(id)).states).toEqual({ gsc: "skipped", ga4: "skipped" });

  expect(await chooseByLinkAction(token, gsc(host))).toEqual({ ok: true });
  expect((await links(id))[0].usedAt).toBeNull();
  expect(await chooseByLinkAction(token, [{ kind: "ga4", property: "properties/111" }])).toEqual({ ok: true });
  const { sources, states } = await rows(id);
  expect(states).toEqual({ gsc: "connected", ga4: "connected" });
  expect(sources).toMatchObject([{ property: "properties/111", confirmedBy: null }, { property: `sc-domain:${host}`, confirmedBy: null }]);
  // Bing is still open for whoever has it; without it the person finishes.
  expect((await findLink(token)).state).toBe("open");
  await withBing(id);
  expect(await checkByLinkAction(token)).toEqual({ ok: true });
  expect(await findLink(token)).toEqual({ state: "used" });
});

it("[K.3] whoever has one source finishes with it; nothing connected is no reason to finish", async () => {
  const { id, host, access } = await site();
  const { token } = await linkTo(id);
  expect(await finishByLinkAction(token)).toEqual(CLOSED);
  expect((await findLink(token)).state).toBe("open");
  fake.control({ service: access });
  expect(await chooseByLinkAction(token, gsc(host))).toEqual({ ok: true });
  expect(await finishByLinkAction(token)).toEqual({ ok: true });
  expect(await findLink(token)).toEqual({ state: "used" });
});

it("[K.3] a link changes nothing that is connected, not even after it broke", async () => {
  const { id, host, access } = await site();
  const by = await newMember();
  fake.control({ service: { sites: [...access.sites, `https://www.${host}/`], properties: access.properties } });
  await chooseProperty(id, "gsc", { property: `sc-domain:${host}` }, by);
  const { token } = await linkTo(id);
  const other = [{ kind: "gsc", property: `https://www.${host}/` }];
  expect(await chooseByLinkAction(token, other)).toEqual(CLOSED);
  await db.update(siteSource).set({ state: "needs_attention" }).where(eq(siteSource.siteId, id));
  expect(await chooseByLinkAction(token, other)).toEqual(CLOSED);
  expect((await rows(id)).sources.find(({ kind }) => kind === "gsc")).toMatchObject({ property: `sc-domain:${host}`, confirmedBy: by });
});

it("[K.3] a sign-in of the team is neither shown to the owner nor used by them", async () => {
  vi.stubEnv("GOOGLE_SERVICE_ACCOUNT", undefined);
  const { id, host, access } = await site();
  const { token } = await linkTo(id);
  fake.control({ accounts: { "agency@example.com": { sites: access.sites, properties: [...access.properties, ...STUDIO.properties] } } });
  const { url } = (await startConsent(id, "session-1"))!;
  expect(url).toContain(id);
  await signedInAccount(id, { email: "agency@example.com", refreshToken: "refresh:agency@example.com" });
  expect((await rows(id)).sources[0].facts.seen).toHaveLength(2);
  const page = await html(token);
  for (const secret of ["agency", "Studio", "Serwis Kowalski"]) expect(page).not.toContain(secret);
  expect((await chooseByLinkAction(token, gsc(host))).ok).toBe(false);
  const { sources } = await rows(id);
  expect(await checkByLinkAction(token)).toEqual({ ok: true });
  expect((await rows(id)).sources).toEqual(sources);
  // Made anew, the link takes the choice over: the sign-in that waited is forgotten.
  await linkTo(id);
  expect((await rows(id)).grants).toEqual([]);
});

it("[K.3] the owner signs in without a session; only what is the site's is kept of the account", async () => {
  vi.stubEnv("GOOGLE_SERVICE_ACCOUNT", undefined);
  const { id, host, access } = await site();
  await withBing(id);
  const { token } = await linkTo(id);
  fake.control({ accounts: { ...ACCOUNTS, "owner@example.com": { sites: [...access.sites, ...STUDIO.sites], properties: [...access.properties, ...STUDIO.properties] } } });
  const none = await signIn(token, "private@example.com");
  // Neither the site nor the token is told to Google.
  for (const secret of [id, token]) expect(decodeURIComponent(none.url)).not.toContain(secret);
  expect(await comeBack(none.back, none.cookie)).toEqual({ token, result: "signed_in" });
  expect(await html(token)).toContain("private@example.com sees no property of this website");

  const owner = await signIn(token, "owner@example.com");
  expect(await comeBack(owner.back)).toEqual({ token: null, result: "failed" });
  expect(await comeBack(owner.back, none.cookie)).toEqual({ token, result: "failed" });
  expect(await finishLinkConsent(owner.cookie, owner.back.searchParams, Date.now() + 11 * 60_000)).toEqual({ token, result: "failed" });
  expect((await rows(id)).grants).toHaveLength(1);
  expect(await comeBack(owner.back, owner.cookie)).toEqual({ token, result: "signed_in" });
  const { sources, grants } = await rows(id);
  expect(grants).toMatchObject([{ email: "owner@example.com" }]);
  expect(JSON.stringify(sources)).not.toMatch(/studio/i);
  // The team's own look does not bring the owner's other websites either.
  await checkSite(id, { opened: true });
  expect(JSON.stringify((await rows(id)).sources)).not.toMatch(/studio/i);
  expect(await chooseByLinkAction(token, [...gsc(host), { kind: "ga4", property: "properties/111" }])).toEqual({ ok: true });
  expect((await rows(id)).sources).toMatchObject([{ grantId: grants[0].id }, { grantId: grants[0].id }]);
  expect(await findLink(token)).toEqual({ state: "used" });
});

it("[K.3] a link withdrawn while its owner was at Google takes no account, and a cookie of a member opens nothing", async () => {
  const { id } = await site();
  const { token, by } = await linkTo(id);
  const { back, cookie } = await signIn(token, "owner@example.com");
  const member = (await startConsent(id, "session-1"))!.cookie;
  expect(await comeBack(back, member)).toEqual({ token: null, result: "failed" });
  web.member = by;
  await revokeLinkAction(id);
  web.member = null;
  expect(await comeBack(back, cookie)).toEqual({ token, result: "failed" });
  expect((await rows(id)).grants).toEqual([]);
});

it("[K.3] tries are counted for each visitor and for each link", async () => {
  const { id } = await site();
  const { token } = await linkTo(id);
  const tooMany = { ok: false, error: "rate_limited" };
  for (let i = 0; i < 60; i++) expect(await finishByLinkAction("x")).toEqual(CLOSED);
  expect(await finishByLinkAction(token)).toEqual(tooMany);
  // Another visitor is not held by that, and many visitors together ask Google no more than one.
  for (let i = 0; i < 60; i++) {
    web.ip = `10.1.0.${i}`;
    expect(await finishByLinkAction(token)).toEqual(CLOSED);
  }
  web.ip = "10.1.1.1";
  expect(await checkByLinkAction(token)).toEqual(tooMany);
});

it("[S.3] of the owner's account a member chooses only what is the site's", async () => {
  const { id, access } = await site();
  const other = { ...access.properties[0], id: "999999", uri: "https://other.example" };
  fake.control({ accounts: { "owner@example.com": { ...access, properties: [...access.properties, other] } } });
  const { token } = await linkTo(id);
  const owner = await signIn(token, "owner@example.com");
  await comeBack(owner.back, owner.cookie);
  expect(await chooseProperty(id, "ga4", { number: "999999" }, await newMember())).not.toEqual({ ok: true });
  expect((await rows(id)).sources.map(({ property }) => property)).toEqual([null, null]);
});

it.each(["withdrawn", "expired"])("[S.3] a sign-in that waited under a %s link is deleted", async (how) => {
  const { id, access } = await site();
  fake.control({ accounts: { "owner@example.com": access } });
  const { token, by } = await linkTo(id);
  const owner = await signIn(token, "owner@example.com");
  await comeBack(owner.back, owner.cookie);
  expect((await rows(id)).grants).toHaveLength(1);
  if (how === "withdrawn") {
    web.member = by;
    await revokeLinkAction(id);
  } else {
    await db.update(connectLink).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(connectLink.siteId, id));
    await watchGoogle();
  }
  const after = await rows(id);
  expect(after.grants).toEqual([]);
  expect(after.sources.map(({ facts }) => facts.grant)).toEqual([undefined, undefined]);
});

it("[K.3] a source the team connected does not let the owner finish with nothing", async () => {
  const { id, host, access } = await site();
  fake.control({ service: access });
  await checkSite(id, { opened: true });
  expect(await chooseProperty(id, "gsc", { property: `sc-domain:${host}` }, await newMember())).toEqual({ ok: true });
  const { token } = await linkTo(id);
  expect(await finishByLinkAction(token)).toEqual(CLOSED);
  expect((await findLink(token)).state).toBe("open");
});

it("[S.3] the hourly job leaves a sign-in that waits under a newer link", async () => {
  const { id, access } = await site();
  fake.control({ accounts: { "owner@example.com": access } });
  const old = await linkTo(id);
  const first = await signIn(old.token, "owner@example.com");
  await comeBack(first.back, first.cookie);
  expect(await chooseByLinkAction(old.token, [{ kind: "gsc", property: access.sites[0] }])).toEqual({ ok: true });
  await finishByLinkAction(old.token);
  await db.update(connectLink).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(connectLink.id, old.id));
  const next = await linkTo(id);
  const second = await signIn(next.token, "owner@example.com");
  await comeBack(second.back, second.cookie);
  await watchGoogle();
  const after = await rows(id);
  expect(after.sources.find(({ kind }) => kind === "ga4")!.facts.grant).toBeTruthy();
  expect(after.grants).toHaveLength(2);
});

it("[S.3] disconnecting what came through a link ends the link that is open", async () => {
  const { id, access } = await site();
  fake.control({ accounts: { "owner@example.com": access } });
  const { token } = await linkTo(id);
  const owner = await signIn(token, "owner@example.com");
  await comeBack(owner.back, owner.cookie);
  expect(await chooseByLinkAction(token, [{ kind: "gsc", property: access.sites[0] }])).toEqual({ ok: true });
  await disconnect(id, "gsc");
  expect(await findLink(token)).toEqual({ state: "revoked" });
});
