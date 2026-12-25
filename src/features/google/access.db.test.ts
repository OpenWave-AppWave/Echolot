import { generateKeyPairSync, randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { AdminStep } from "@/platform/auth/access";
import { db } from "@/platform/db/client";
import { type GoogleKind, googleGrant, googleSource, siteSource } from "@/platform/db/schema";
import { parseKeyFile, removeOauthClient, removeServiceAccount, saveOauthClient, saveServiceAccount } from "@/platform/providers/google";
import { siteFlows } from "@/platform/runs/flow-data";
import { ACCOUNTS, FAKE_CLIENT, startFakeGoogle, STUDIO } from "@/test/google/server";
import { newMember, newSite } from "@/test/sites";
import { checkSite, chooseProperty, disconnect, skip, unskip, watchGoogle } from "./access";
import { finishConsent, startConsent } from "./oauth";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const KEY = JSON.stringify({ type: "service_account", client_email: "echolot@example.iam.gserviceaccount.com", private_key: privateKey });
const MINE = ACCOUNTS["owner@example.com"];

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
});
afterAll(async () => {
  await fake.close();
  await db.$client.end();
});

/** A site of its own host, answering with www, and the fake's data moved to it. */
async function site() {
  const host = `kowalski-${randomBytes(4).toString("hex")}.example`;
  const { id } = await newSite(host, { displayUrl: `https://www.${host}/` });
  const access = { sites: [`https://www.${host}/`, `sc-domain:${host}`], properties: [{ ...MINE.properties[0], uri: `https://www.${host}` }] };
  return { id, host, access };
}
const sources = async (siteId: string) => {
  const [rows, states] = await Promise.all([db.select().from(googleSource).where(eq(googleSource.siteId, siteId)), db.select().from(siteSource).where(eq(siteSource.siteId, siteId))]);
  const of = (kind: GoogleKind) => ({ ...rows.find((row) => row.kind === kind)!, state: states.find((one) => one.kind === kind)?.state, code: states.find((one) => one.kind === kind)?.lastErrorCode });
  return { gsc: of("gsc"), ga4: of("ga4") };
};
const look = (id: string) => checkSite(id, { opened: true });
const settled = async (id: string) => (await siteFlows([id]))[0].site.dataSettled;
/** A site with both sources confirmed by a member, read with the shared address. */
async function confirmed() {
  const one = await site();
  const by = await newMember();
  fake.control({ service: one.access });
  await look(one.id);
  expect(await chooseProperty(one.id, "gsc", { property: `sc-domain:${one.host}` }, by)).toEqual({ ok: true });
  expect(await chooseProperty(one.id, "ga4", { property: "properties/111" }, by)).toEqual({ ok: true });
  return { ...one, by };
}

it("[K.3][F1.2] the address connects nothing by itself: what is found waits for a member, also when the worker finds it", async () => {
  const { id, host, access } = await site();
  await look(id);
  let now = await sources(id);
  expect(now.gsc).toMatchObject({ state: "not_connected", property: null, facts: { seen: [], code: null } });
  expect(now.gsc.watchUntil!.getTime()).toBeGreaterThan(Date.now() + 2 * 86_400_000);

  fake.control({ service: access });
  await watchGoogle();
  now = await sources(id);
  expect(now.gsc).toMatchObject({ state: "not_connected", property: null, watchUntil: null, facts: { seen: [{ property: `sc-domain:${host}`, matches: true }, { property: `https://www.${host}/`, matches: true }] } });
  expect(now.ga4).toMatchObject({ state: "not_connected", property: null, facts: { seen: [{ property: "properties/111", name: "Serwis Kowalski", matches: true }] } });
  expect(await settled(id)).toBe(false);

  const by = await newMember();
  expect(await chooseProperty(id, "gsc", { property: `sc-domain:${host}` }, by)).toEqual({ ok: true });
  expect(await chooseProperty(id, "ga4", { property: "properties/111" }, by)).toEqual({ ok: true });
  now = await sources(id);
  expect(now.gsc).toMatchObject({ state: "connected", grantId: null, timeZone: "America/Los_Angeles", confirmedBy: by });
  expect(now.ga4).toMatchObject({ state: "connected", name: "Serwis Kowalski", timeZone: "Europe/Warsaw", confirmedBy: by });
  expect(await settled(id)).toBe(true);
  // What could be chosen is not kept beside what was.
  for (const one of [now.gsc, now.ga4]) expect(Object.keys(one.facts).sort()).toEqual(["checkedAt", "matches"]);
});

it("[F1.2] access given in one place only offers that one, and nothing of another site is offered or stored", async () => {
  const { id, access } = await site();
  fake.control({ service: { sites: [...access.sites, ...STUDIO.sites], properties: STUDIO.properties } });
  await look(id);
  const now = await sources(id);
  expect(now.gsc.facts.seen).toHaveLength(2);
  expect(now.ga4).toMatchObject({ state: "not_connected", property: null, facts: { seen: [] } });
  expect(JSON.stringify(now)).not.toContain("studio");
});

it("[F1.2] a property of another protocol or host is offered only as not the site's", async () => {
  const { id, host } = await site();
  const by = await newMember();
  fake.control({ service: { sites: [`http://${host}/`], properties: [] } });
  await look(id);
  expect((await sources(id)).gsc).toMatchObject({ facts: { seen: [{ property: `http://${host}/`, matches: false }] } });
  expect(await chooseProperty(id, "gsc", { property: `http://${host}/` }, by)).toEqual({ ok: true });
  expect((await sources(id)).gsc.facts.matches).toBe(false);
});

it("[F1.2] a measurement id is named as such; a number is read by itself; another site's property is refused", async () => {
  const { id, host, access } = await site();
  const by = await newMember();
  fake.control({ service: { sites: STUDIO.sites, properties: [...access.properties, ...STUDIO.properties] }, listCut: true });
  await look(id);
  expect(await chooseProperty(id, "ga4", { number: " G-ABC123 " }, by)).toEqual({ ok: false, error: "google_measurement_id" });
  expect(await chooseProperty(id, "ga4", { number: "abc" }, by)).toEqual({ ok: false, error: "google_property_number" });
  expect(await chooseProperty(id, "ga4", { number: "999999" }, by)).toEqual({ ok: false, error: "google_property_unseen" });
  for (const property of ["properties/222?x=", "properties/../accountSummaries"]) expect(await chooseProperty(id, "ga4", { property }, by)).toEqual({ ok: false, error: "google_property_unseen" });
  expect(await chooseProperty(id, "gsc", { property: "sc-domain:studio.example" }, by)).toEqual({ ok: false, error: "google_property_elsewhere" });
  expect(await chooseProperty(id, "gsc", { property: `sc-domain:${host}` }, by)).toEqual({ ok: false, error: "google_property_elsewhere" });
  // A property the cut list does not hold, without a stream of this site: taken by its number, and marked.
  expect(await chooseProperty(id, "ga4", { number: "222" }, by)).toEqual({ ok: true });
  expect((await sources(id)).ga4).toMatchObject({ property: "properties/222", name: "Studio", facts: { matches: false } });
});

it("[F1.2] a cut list never means lost access, and a new look updates whether the property measures the site", async () => {
  const { id, access } = await confirmed();
  fake.control({ listCut: true });
  await look(id);
  expect((await sources(id)).ga4).toMatchObject({ state: "connected", facts: { matches: true } });
  fake.control({ service: { ...access, properties: [{ ...access.properties[0], uri: "https://inny.example" }] } });
  await look(id);
  expect((await sources(id)).ga4).toMatchObject({ state: "connected", facts: { matches: false } });
});

it("[F1.2] lost access is watched until it is back; a passing trouble is told and changes nothing", async () => {
  const { id, access } = await confirmed();
  fake.control({ quota: true });
  await look(id);
  let now = await sources(id);
  expect(now.gsc).toMatchObject({ state: "connected", facts: { code: "too_many" } });
  expect(now.ga4).toMatchObject({ state: "connected", facts: { code: "too_many" } });
  expect(Date.parse(now.ga4.facts.checkedAt!)).toBeGreaterThan(Date.now() - 60_000);
  fake.control({ quota: false, service: { sites: [], properties: [] } });
  await look(id);
  now = await sources(id);
  expect(now.gsc).toMatchObject({ state: "needs_attention", code: "google_no_access" });
  expect(now.ga4).toMatchObject({ state: "needs_attention", code: "google_no_access" });
  expect(now.gsc.watchUntil!.getTime()).toBeGreaterThan(Date.now() + 2 * 86_400_000);
  fake.control({ service: access });
  await watchGoogle();
  expect((await sources(id)).gsc).toMatchObject({ state: "connected", code: null, watchUntil: null, facts: { matches: true } });
  fake.control({ keyGone: true });
  await look(id);
  expect((await sources(id)).ga4).toMatchObject({ state: "needs_attention", code: "google_key_refused" });
});

it("[E.2][F1.2] a source that needs attention can be disconnected or skipped, and skipping the step leaves it", async () => {
  const { id } = await confirmed();
  fake.control({ service: { sites: [], properties: [] } });
  await look(id);
  await skip(id);
  expect((await sources(id)).gsc.state).toBe("needs_attention");
  await skip(id, ["gsc"], true);
  expect((await sources(id)).gsc).toMatchObject({ state: "skipped", property: null, watchUntil: null });
  await disconnect(id, "ga4");
  expect((await sources(id)).ga4).toMatchObject({ state: "not_connected", property: null, facts: { disconnected: true } });
});

it("[E.2] a disconnected source keeps nothing and is not watched, a skipped one is not looked at until it is wanted", async () => {
  const { id, access } = await site();
  await skip(id);
  expect(await settled(id)).toBe(true);
  fake.control({ service: access });
  await look(id);
  expect((await sources(id)).gsc.state).toBe("skipped");
  await unskip(id, "gsc");
  await look(id);
  expect(await chooseProperty(id, "gsc", { property: access.sites[0] }, await newMember())).toEqual({ ok: true });
  await disconnect(id, "gsc");
  expect((await sources(id)).gsc.facts).toEqual({ disconnected: true });
  await look(id);
  expect((await sources(id)).gsc).toMatchObject({ state: "not_connected", property: null, watchUntil: null, facts: { disconnected: true, seen: [{}, {}] } });
});

it("[K.1][F1.2] removing the key stops its sources at once, and a new key queues a check of them", async () => {
  vi.stubEnv("GOOGLE_SERVICE_ACCOUNT", undefined);
  const by = await newMember();
  const save = () => db.transaction((tx) => saveServiceAccount({ tx, id: by } as AdminStep, parseKeyFile(KEY)!));
  await save();
  const { id, access } = await confirmed();
  await save();
  expect((await sources(id)).gsc.watchUntil!.getTime()).toBeGreaterThan(Date.now());
  // The worker checks a queued source although nobody opened the page.
  fake.control({ service: { sites: [], properties: access.properties } });
  await watchGoogle();
  expect((await sources(id)).gsc.state).toBe("needs_attention");
  expect((await sources(id)).ga4).toMatchObject({ state: "connected", watchUntil: null });

  expect(await db.transaction((tx) => removeServiceAccount({ tx, id: by } as AdminStep))).toEqual({ ok: true });
  const now = await sources(id);
  for (const one of [now.gsc, now.ga4]) expect(one).toMatchObject({ state: "needs_attention", code: "google_way_removed", watchUntil: null });
});

/** Goes to the fake consent screen and picks an account, as a browser would. */
async function signIn(siteId: string, account: string | null, sessionId = "session-1") {
  const started = (await startConsent(siteId, sessionId))!;
  const screen = await (await fetch(started.url)).text();
  const links = [...screen.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].map(([, href, label]) => ({ query: new URL(href.replaceAll("&amp;", "&")).searchParams, label }));
  return { cookie: started.cookie, url: new URL(started.url), query: links.find(({ label }) => label === (account ?? "Cancel"))!.query };
}

it("[F1.2] the button: only reading is asked for, and a wrong, late or foreign return is refused", async () => {
  const { id } = await site();
  const { cookie, url, query } = await signIn(id, "owner@example.com");
  expect(url.searchParams.get("scope")).toBe("openid email https://www.googleapis.com/auth/webmasters.readonly https://www.googleapis.com/auth/analytics.readonly");
  expect(url.searchParams.get("code_challenge_method")).toBe("S256");
  expect(url.searchParams.get("redirect_uri")).toBe("http://localhost:3004/api/google/callback");
  const failed = { siteId: id, result: "failed" };
  const changed = new URLSearchParams(query);
  changed.set("state", `${id}.another`);
  expect(await finishConsent(cookie, changed, "session-1")).toEqual(failed);
  expect(await finishConsent(undefined, query, "session-1")).toEqual(failed);
  expect(await finishConsent(cookie, query, "session-2")).toEqual(failed);
  expect(await finishConsent(cookie, query, "session-1", Date.now() + 11 * 60_000)).toEqual(failed);
  expect(await db.$count(googleGrant, eq(googleGrant.siteId, id))).toBe(0);
  const refused = await signIn(id, null);
  expect(await finishConsent(refused.cookie, refused.query, "session-1")).toEqual({ siteId: id, result: "denied" });
});

it("[F1.2] three accounts, a choice, a withdrawn access, an account without the property and a reconnection", async () => {
  vi.stubEnv("GOOGLE_SERVICE_ACCOUNT", undefined);
  const { id, host, access } = await site();
  const by = await newMember();
  fake.control({ accounts: { ...ACCOUNTS, "owner@example.com": access } });
  const back = async (account: string) => {
    const { cookie, query } = await signIn(id, account);
    expect(await finishConsent(cookie, query, "session-1")).toEqual({ siteId: id, result: "signed_in" });
  };
  await back("private@example.com");
  expect((await sources(id)).gsc).toMatchObject({ state: "not_connected", facts: { seen: [] } });
  await back("owner@example.com");
  // Nothing is taken without a person, and the account that saw nothing is forgotten.
  expect((await sources(id)).gsc).toMatchObject({ state: "not_connected", property: null, facts: { seen: [{ property: `sc-domain:${host}` }, {}] } });
  const [grant] = await db.select().from(googleGrant).where(eq(googleGrant.siteId, id));
  expect(grant.email).toBe("owner@example.com");
  expect(grant.sealedToken).not.toContain("refresh:");
  expect(await chooseProperty(id, "gsc", { property: `sc-domain:${host}` }, by)).toEqual({ ok: true });
  expect((await sources(id)).gsc.facts.seen).toBeUndefined();
  expect(await chooseProperty(id, "ga4", { property: "properties/111" }, by)).toEqual({ ok: true });
  expect((await sources(id)).ga4).toMatchObject({ state: "connected", grantId: grant.id });

  fake.control({ revoked: ["owner@example.com"] });
  await look(id);
  expect((await sources(id)).gsc).toMatchObject({ state: "needs_attention", code: "google_revoked" });
  const asked = fake.asked.length;
  await look(id);
  await watchGoogle();
  expect(fake.asked.length).toBe(asked);

  fake.control({ revoked: [] });
  await back("private@example.com");
  let now = await sources(id);
  for (const one of [now.gsc, now.ga4]) expect(one).toMatchObject({ state: "needs_attention", grantId: grant.id, facts: { lacks: "private@example.com" } });

  await back("owner@example.com");
  now = await sources(id);
  expect(now.gsc).toMatchObject({ state: "connected", code: null, property: `sc-domain:${host}` });
  expect(now.gsc.facts.lacks).toBeUndefined();
  expect(now.ga4.state).toBe("connected");
  const grants = await db.select().from(googleGrant).where(eq(googleGrant.siteId, id));
  expect(grants.map(({ id: one }) => one)).toEqual([now.gsc.grantId]);
  expect(grants[0].id).not.toBe(grant.id);

  await disconnect(id, "gsc");
  await disconnect(id, "ga4");
  expect(await db.$count(googleGrant, eq(googleGrant.siteId, id))).toBe(0);
});

it("[F1.2] removing the OAuth client stops the signed-in sources and drops the sign-ins nothing reads with", async () => {
  vi.stubEnv("GOOGLE_SERVICE_ACCOUNT", undefined);
  vi.stubEnv("GOOGLE_OAUTH_CLIENT_ID", undefined);
  vi.stubEnv("GOOGLE_OAUTH_CLIENT_SECRET", undefined);
  const by = await newMember();
  await db.transaction((tx) => saveOauthClient({ tx, id: by } as AdminStep, FAKE_CLIENT));
  const { id, host, access } = await site();
  fake.control({ accounts: { "owner@example.com": access } });
  const { cookie, query } = await signIn(id, "owner@example.com");
  await finishConsent(cookie, query, "session-1");
  expect(await chooseProperty(id, "gsc", { property: `sc-domain:${host}` }, by)).toEqual({ ok: true });

  await db.transaction((tx) => removeOauthClient({ tx, id: by } as AdminStep));
  const now = await sources(id);
  expect(now.gsc).toMatchObject({ state: "needs_attention", code: "google_way_removed" });
  expect(now.ga4.facts).toEqual(expect.not.objectContaining({ grant: expect.anything(), seen: expect.anything() }));
  expect(await db.$count(googleGrant, eq(googleGrant.siteId, id))).toBe(1);
});

it("the database holds no property without a confirmation", async () => {
  const { id } = await site();
  await expect(db.insert(googleSource).values({ siteId: id, kind: "gsc", property: "sc-domain:x.example" })).rejects.toThrow();
  expect(await db.$count(googleSource, and(eq(googleSource.siteId, id), eq(googleSource.kind, "gsc")))).toBe(0);
});
