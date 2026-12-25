import { generateKeyPairSync, randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { type GoogleKind, googleGrant, googleSource, siteSource } from "@/platform/db/schema";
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

/** A site of its own host, and the fake's data moved to it. */
async function site() {
  const host = `kowalski-${randomBytes(4).toString("hex")}.example`;
  const { id } = await newSite(host);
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

it("[K.3] the address alone connects: not found yet, then taken by itself once access is given, the domain property first", async () => {
  const { id, host, access } = await site();
  await look(id);
  let now = await sources(id);
  expect(now.gsc).toMatchObject({ state: "not_connected", property: null, facts: { seen: [], code: null } });
  expect(now.gsc.watchUntil!.getTime()).toBeGreaterThan(Date.now() + 2 * 86_400_000);
  expect(await settled(id)).toBe(false);

  fake.control({ service: access });
  await watchGoogle();
  now = await sources(id);
  expect(now.gsc).toMatchObject({ state: "connected", property: `sc-domain:${host}`, grantId: null, timeZone: "America/Los_Angeles", confirmedBy: null, watchUntil: null });
  expect(now.ga4).toMatchObject({ state: "connected", property: "properties/111", name: "Serwis Kowalski", timeZone: "Europe/Warsaw", facts: { matches: true } });
  expect(await settled(id)).toBe(true);
});

it("[F1.2] access given in one place only connects that one, and nothing of another site is offered or stored", async () => {
  const { id, access } = await site();
  fake.control({ service: { sites: [...access.sites, ...STUDIO.sites], properties: STUDIO.properties } });
  await look(id);
  const now = await sources(id);
  expect(now.gsc.state).toBe("connected");
  expect(now.ga4).toMatchObject({ state: "not_connected", property: null, facts: { seen: [] } });
  expect(JSON.stringify(now)).not.toContain("studio");
});

it("[F1.2] two properties of one site wait for a person; a measurement id is named as such; another site's property is refused", async () => {
  const { id, host, access } = await site();
  const by = await newMember();
  fake.control({ service: { sites: STUDIO.sites, properties: [...access.properties, { ...access.properties[0], id: "112", name: "Second" }, ...STUDIO.properties] } });
  await look(id);
  expect((await sources(id)).ga4).toMatchObject({ state: "not_connected", facts: { seen: [{ property: "properties/111" }, { property: "properties/112" }] } });
  expect(await chooseProperty(id, "ga4", { number: " G-ABC123 " }, by)).toEqual({ ok: false, error: "google_measurement_id" });
  expect(await chooseProperty(id, "ga4", { number: "abc" }, by)).toEqual({ ok: false, error: "google_property_number" });
  expect(await chooseProperty(id, "ga4", { number: "999999" }, by)).toEqual({ ok: false, error: "google_property_unseen" });
  expect(await chooseProperty(id, "gsc", { property: "sc-domain:studio.example" }, by)).toEqual({ ok: false, error: "google_property_elsewhere" });
  expect(await chooseProperty(id, "gsc", { property: `sc-domain:${host}` }, by)).toEqual({ ok: false, error: "google_property_elsewhere" });
  expect(await chooseProperty(id, "ga4", { property: "properties/112" }, by)).toEqual({ ok: true });
  expect((await sources(id)).ga4).toMatchObject({ state: "connected", name: "Second", confirmedBy: by });
  // A property without a stream of this site can be named by its number, and is marked.
  await disconnect(id, "ga4");
  expect(await chooseProperty(id, "ga4", { number: "222" }, by)).toEqual({ ok: true });
  expect((await sources(id)).ga4).toMatchObject({ property: "properties/222", facts: { matches: false } });
});

it("[F1.2] lost access asks for a person, a passing trouble does not, and access given again works again", async () => {
  const { id, access } = await site();
  fake.control({ service: access });
  await look(id);
  fake.control({ quota: true });
  await look(id);
  expect((await sources(id)).gsc.state).toBe("connected");
  fake.control({ quota: false, service: { sites: [], properties: [] } });
  await look(id);
  expect((await sources(id)).gsc).toMatchObject({ state: "needs_attention", code: "google_no_access" });
  expect(await settled(id)).toBe(true);
  fake.control({ service: access });
  await look(id);
  expect((await sources(id)).gsc).toMatchObject({ state: "connected", code: null });
  fake.control({ keyGone: true });
  await look(id);
  expect((await sources(id)).ga4).toMatchObject({ state: "needs_attention", code: "google_key_refused" });
});

it("[E.2] a disconnected source is not taken again by itself, a skipped one is not looked at until it is wanted", async () => {
  const { id, access } = await site();
  await skip(id);
  expect(await settled(id)).toBe(true);
  fake.control({ service: access });
  await look(id);
  expect((await sources(id)).gsc.state).toBe("skipped");
  await unskip(id, "gsc");
  await look(id);
  expect((await sources(id)).gsc.state).toBe("connected");
  await disconnect(id, "gsc");
  await look(id);
  await watchGoogle(new Date());
  expect((await sources(id)).gsc).toMatchObject({ state: "not_connected", property: null, facts: { manual: true, seen: [{}, {}] } });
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

it("[F1.2] three accounts, a choice, a withdrawn access and a reconnection", async () => {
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
  // A signed-in account is never taken without a person, and the account that saw nothing is forgotten.
  expect((await sources(id)).gsc).toMatchObject({ state: "not_connected", property: null, facts: { seen: [{ property: `sc-domain:${host}` }, {}] } });
  const [grant] = await db.select().from(googleGrant).where(eq(googleGrant.siteId, id));
  expect(grant.email).toBe("owner@example.com");
  expect(grant.sealedToken).not.toContain("refresh:");
  expect(await chooseProperty(id, "gsc", { property: `sc-domain:${host}` }, by)).toEqual({ ok: true });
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
  await back("owner@example.com");
  const now = await sources(id);
  expect(now.gsc).toMatchObject({ state: "connected", code: null, property: `sc-domain:${host}` });
  expect(now.ga4.state).toBe("connected");
  const grants = await db.select().from(googleGrant).where(eq(googleGrant.siteId, id));
  expect(grants.map(({ id: one }) => one)).toEqual([now.gsc.grantId]);
  expect(grants[0].id).not.toBe(grant.id);

  await disconnect(id, "gsc");
  await disconnect(id, "ga4");
  expect(await db.$count(googleGrant, eq(googleGrant.siteId, id))).toBe(0);
});

it("the database holds no property without a confirmation", async () => {
  const { id } = await site();
  await expect(db.insert(googleSource).values({ siteId: id, kind: "gsc", property: "sc-domain:x.example" })).rejects.toThrow();
  expect(await db.$count(googleSource, and(eq(googleSource.siteId, id), eq(googleSource.kind, "gsc")))).toBe(0);
});
