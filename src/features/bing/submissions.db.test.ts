import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../messages/en.json";
import { db } from "@/platform/db/client";
import { bingSource, changeSubmission, indexNow, page, run, runPlan, runStep, session, sitemapAddress, siteSource, user } from "@/platform/db/schema";
import { executeRun } from "@/platform/runs/execute-run";
import { recordSiteChange } from "@/platform/runs/events";
import { encryptSecret } from "@/platform/secrets/secrets";
import { type Behaviour, startFakeBing } from "@/test/bing/server";
import { startFakeIndexNow } from "@/test/indexnow/server";
import { newMember, newSite } from "@/test/sites";
import { disconnectBing } from "./access";
import { makeKey, submitAll, switchBing, switchOff, switchOn } from "./indexnow";
import { planSubmissions, SUBMISSION_STEPS, submissionsOf, submitSoon, waitingFor } from "./submissions";

const KEY = "invented-bing-key";
const HOUR = 3_600_000;
const signal = new AbortController().signal;
/** What the invented websites answer, by address without the scheme. Everything else is missing. */
const files = new Map<string, { status?: number; text?: string; location?: string }>();
const website = createServer((request, response) => {
  const { status = 200, text = "", location } = files.get(`${request.headers.host}${request.url}`) ?? { status: 404 };
  response.writeHead(status, location ? { location } : {}).end(text);
});

let bing: Awaited<ReturnType<typeof startFakeBing>>;
let index: Awaited<ReturnType<typeof startFakeIndexNow>>;
beforeAll(async () => {
  [bing, index] = await Promise.all([startFakeBing(), startFakeIndexNow()]);
  await new Promise<void>((done) => website.listen(0, "127.0.0.1", done));
});
beforeEach(() => {
  vi.stubEnv("BING_TEST_URL", bing.url);
  vi.stubEnv("INDEXNOW_TEST_URL", index.url);
  vi.stubEnv("WEBSITES_TEST_URL", `http://127.0.0.1:${(website.address() as AddressInfo).port}`);
  bing.control({ reset: true });
  index.control({ reset: true });
  files.clear();
});
afterAll(async () => {
  await Promise.all([bing.close(), index.close(), new Promise((done) => website.close(done))]);
  await db.$client.end();
});

async function newPages(basePath = "") {
  const host = `www.zmiany-${randomBytes(4).toString("hex")}.example`;
  const { id } = await newSite(host.slice(4), { displayUrl: `https://${host}${basePath || "/"}`, basePath, confirmedAt: new Date() });
  const rows = await db.insert(page).values([["/", "home"], ["/oferta", "offer"], ["/cennik", "pricing"]].map(([address, kind]) => ({ siteId: id, address: `${basePath}${address}`, kind: kind as "home", studied: true }))).returning();
  return { id, host, at: (path: string) => `https://${host}${path}`, pageId: Object.fromEntries(rows.map((row) => [row.address, row.id])) };
}
type Site = Awaited<ReturnType<typeof newPages>>;
const sitemap = ({ host }: Site, ...paths: string[]) => files.set(`${host}/sitemap.xml`, { text: `<urlset>${paths.map((one) => `<url><loc>https://${host}${one}</loc></url>`).join("")}</urlset>` });
const setupOf = async (siteId: string) => (await db.select().from(indexNow).where(eq(indexNow.siteId, siteId)))[0];
async function withFile(site: Site) {
  await makeKey(site.id);
  const { key } = await setupOf(site.id);
  files.set(`${site.host}/${key}.txt`, { text: `${key}\n` });
  return key;
}
async function withIndexNow() {
  const site = await newPages();
  const key = await withFile(site);
  expect(await switchOn(site.id, signal)).toEqual({ ok: true });
  return { ...site, key };
}
async function withBing(behaviour: Behaviour = {}) {
  const site = await newPages();
  const siteUrl = site.at("/");
  bing.control({ keys: { [KEY]: [{ url: siteUrl, verified: true }] }, ...behaviour });
  await db.insert(bingSource).values({ siteId: site.id, siteUrl, sealedKey: encryptSecret(KEY, { table: "bing_source", row: site.id, field: "sealed_key", context: [bing.url] }), confirmedAt: new Date(), submitSince: new Date(Date.now() - HOUR) });
  await db.insert(siteSource).values({ siteId: site.id, kind: "bing", state: "connected" });
  return site;
}
const changed = ({ id, pageId }: Site, address: string, at = new Date()) => db.transaction((tx) => recordSiteChange(tx, { siteId: id, pageId: pageId[address], at, field: "title", before: "a", after: "b", planned: false }));
async function submit(siteId: string) {
  const [{ id }] = await db.insert(run).values({ siteId, kind: "submission" }).returning();
  await executeRun(id, { submission: SUBMISSION_STEPS }, signal, { tries: 1, firstPauseMs: 1 });
  return (await db.select().from(runStep).where(eq(runStep.runId, id)))[0];
}
const told = (siteId: string) => db.select().from(changeSubmission).where(eq(changeSubmission.siteId, siteId)).orderBy(changeSubmission.url);
const sent = () => index.asked.map(({ body }) => (body as { urlList: string[] }).urlList);
const planOf = async (siteId: string) => (await db.select().from(runPlan).where(and(eq(runPlan.siteId, siteId), eq(runPlan.kind, "submission"))))[0]?.startsAt;

it("[F8.3] IndexNow is switched on only when the file is found at the root, on the same host, with the key and nothing else", async () => {
  const site = await newPages();
  await makeKey(site.id);
  const { key } = await setupOf(site.id);
  expect(key).toMatch(/^[a-zA-Z0-9-]{8,128}$/);
  await makeKey(site.id);
  expect((await setupOf(site.id)).key).toBe(key);
  const file = `${site.host}/${key}.txt`;
  const refused = async (detail: string) => {
    expect(await switchOn(site.id, signal)).toEqual({ ok: false, error: "indexnow_file", detail });
    expect((await setupOf(site.id)).enabledAt).toBeNull();
    expect(en.runs.reasons).toHaveProperty(detail);
  };
  await refused("indexnow_file_missing");
  files.set(file, { text: `<title>${key}</title>` });
  await refused("indexnow_file_wrong");
  files.set(file, { text: "x".repeat(70_000) });
  await refused("indexnow_file_wrong");
  files.set(file, { status: 301, location: `https://${site.host.slice(4)}/${key}.txt` });
  files.set(file.slice(4), { text: key });
  await refused("indexnow_file_moved");
  files.set(file, { text: `\uFEFF${key}\r\n` });
  expect(await switchOn(site.id, signal)).toEqual({ ok: true });
  expect(await setupOf(site.id)).toMatchObject({ enabledAt: expect.any(Date), problem: null });
  for (const code of ["indexnow_key_refused", "indexnow_urls_refused", "indexnow_not_valid", "indexnow_key_pending"]) expect(en.runs.reasons).toHaveProperty(code);
});

it("[F8.3] [C10] every changed page is told once, two changes of one address as one, and a later change again", async () => {
  const site = await withIndexNow();
  const { id, host, key, at } = site;
  await changed(site, "/", new Date(Date.now() - HOUR));
  expect(await waitingFor(id, "indexnow")).toEqual([]);
  await changed(site, "/oferta");
  await changed(site, "/oferta", new Date(Date.now() + 5));
  await changed(site, "/");
  expect((await submit(id)).status).toBe("done");
  expect(index.asked).toEqual([{ path: "POST /indexnow", body: { host, key, keyLocation: at(`/${key}.txt`), urlList: expect.arrayContaining([at("/"), at("/oferta")]) } }]);
  expect(sent()[0]).toHaveLength(2);
  expect(await told(id)).toMatchObject([{ url: at("/"), accepted: true, code: null, pageId: site.pageId["/"] }, { url: at("/oferta"), accepted: true }]);
  await submit(id);
  expect(index.asked).toHaveLength(1);
  await changed(site, "/oferta", new Date(Date.now() + 1000));
  await submit(id);
  expect(sent()[1]).toEqual([at("/oferta")]);
});

it("[C10] 202 is accepted while the key is checked; a refusal keeps the address waiting, and one about the key stops until a person checks again", async () => {
  const site = await withIndexNow();
  const { id } = site;
  await changed(site, "/oferta");
  index.control({ status: 503 });
  expect(await submit(id)).toMatchObject({ status: "failed", errorCode: "provider_error" });
  await submit(id);
  // A refused try is replaced by the next one.
  expect(await told(id)).toMatchObject([{ accepted: false, code: "provider_error" }]);
  expect(await waitingFor(id, "indexnow")).toHaveLength(1);
  for (const [status, code] of [[403, "indexnow_key_refused"], [422, "indexnow_urls_refused"], [400, "indexnow_not_valid"]] as const) {
    index.control({ reset: true, status });
    expect((await submit(id)).errorCode).toBe(code);
    await submit(id);
    expect(index.asked).toHaveLength(1);
    expect((await setupOf(id)).problem).toBe(code);
    const { enabledAt } = await setupOf(id);
    expect(await switchOn(id, signal)).toEqual({ ok: true });
    // Still on since the same moment, so what waited still waits.
    expect(await setupOf(id)).toMatchObject({ problem: null, enabledAt });
  }
  index.control({ reset: true, status: 429 });
  expect((await submit(id)).errorCode).toBe("too_many");
  await submit(id);
  expect(index.asked).toHaveLength(1);
  expect((await setupOf(id)).retryAt!.getTime()).toBeGreaterThan(Date.now() + 50 * 60_000);
  await db.update(indexNow).set({ retryAt: null }).where(eq(indexNow.siteId, id));
  index.control({ status: 202 });
  expect((await submit(id)).status).toBe("done");
  expect(await told(id)).toMatchObject([{ accepted: true, code: "indexnow_key_pending" }]);
  expect(await waitingFor(id, "indexnow")).toEqual([]);
});

it("[F8.3] the file is looked for again before sending, and nothing is sent without it or after switching off", async () => {
  const site = await withIndexNow();
  const { id, host, key } = site;
  await changed(site, "/oferta");
  files.delete(`${host}/${key}.txt`);
  expect((await submit(id)).errorCode).toBe("indexnow_file_missing");
  expect(await setupOf(id)).toMatchObject({ problem: "indexnow_file_missing" });
  expect(index.asked).toEqual([]);
  // Once it is back nobody has to do anything here.
  files.set(`${host}/${key}.txt`, { text: key });
  await switchOff(id);
  expect((await submit(id)).errorCode).toBe("not_connected");
  expect(index.asked).toEqual([]);
  await switchOn(id, signal);
  // What changed before it was switched on again is not told.
  expect(await waitingFor(id, "indexnow")).toEqual([]);
});

it("[F8.3] the first reading of the sitemap tells nothing, a new address later is told, and one press tells all of them", async () => {
  const site = await withIndexNow();
  const { id, at } = site;
  sitemap(site, "/", "/oferta");
  await submit(id);
  expect(index.asked).toEqual([]);
  const nextDay = () => db.update(indexNow).set({ sitemapAt: new Date(Date.now() - 24 * HOUR) }).where(eq(indexNow.siteId, id));
  await nextDay();
  // A sitemap that does not open today takes nothing away and makes nothing new.
  files.delete(`${site.host}/sitemap.xml`);
  await submit(id);
  expect(await db.$count(sitemapAddress, eq(sitemapAddress.siteId, id))).toBe(2);
  sitemap(site, "/", "/oferta", "/nowa");
  files.get(`${site.host}/sitemap.xml`)!.text += "<url><loc>https://studio.example/obca</loc></url>";
  await submit(id);
  expect(sent()).toEqual([[at("/nowa")]]);
  await submit(id);
  expect(index.asked).toHaveLength(1);
  expect(await submitAll(id)).toEqual({ ok: true });
  await submit(id);
  expect(sent()[1].sort()).toEqual([at("/"), at("/nowa"), at("/oferta")]);
  await submit(id);
  expect(index.asked).toHaveLength(2);
  expect((await submissionsOf(id)).last).toMatchObject([{ channel: "indexnow", accepted: true, addresses: 3 }, { url: at("/nowa"), addresses: 1 }]);
  await switchOff(id);
  expect(await submitAll(id)).toEqual({ ok: false, error: "indexnow_off" });
});

it("[F8.3] of a site that is a part of a host only its own part is told, with the file at the root of the host", async () => {
  const site = await newPages("/pl");
  const key = await withFile(site);
  await switchOn(site.id, signal);
  sitemap(site, "/pl/", "/pl/nowa", "/plan", "/en/");
  await submit(site.id);
  await submitAll(site.id);
  await submit(site.id);
  expect(index.asked[0].body).toMatchObject({ keyLocation: site.at(`/${key}.txt`), urlList: [site.at("/pl/"), site.at("/pl/nowa")] });
});

it("[F8.4] Bing is told about changed offer and pricing pages within the quota read just before, and the rest waits", async () => {
  const site = await withBing({ quota: 1 });
  const { id, at } = site;
  await changed(site, "/");
  await changed(site, "/cennik", new Date(Date.now() - 2000));
  await changed(site, "/oferta", new Date(Date.now() - 1000));
  expect((await submit(id)).status).toBe("done");
  expect(bing.asked).toEqual([`GET GetUrlSubmissionQuota ${at("/")}`, `POST SubmitUrlBatch ${at("/")} ${at("/cennik")}`]);
  expect((await waitingFor(id, "bing")).map(({ url }) => url)).toEqual([at("/oferta")]);
  expect((await submissionsOf(id)).source).toMatchObject({ quotaDay: 1, quotaReadAt: expect.any(Date) });
  // A quota of nothing is no failure: the page goes on waiting.
  bing.control({ quota: 0 });
  expect((await submit(id)).status).toBe("done");
  expect(bing.asked.filter((one) => one.startsWith("POST"))).toHaveLength(1);
  bing.control({ quota: 9 });
  await submit(id);
  expect(await waitingFor(id, "bing")).toEqual([]);
  expect(index.asked).toEqual([]);
});

it("[F8.4] a submission Bing refuses stays waiting and is said with its reason; only a refused key ends the connection", async () => {
  const site = await withBing({ submitError: 14 });
  const { id } = site;
  const state = async () => (await db.select().from(siteSource).where(eq(siteSource.siteId, id)))[0].state;
  await changed(site, "/oferta");
  expect((await submit(id)).errorCode).toBe("bing_no_access");
  expect(await state()).toBe("connected");
  expect(await told(id)).toMatchObject([{ channel: "bing", accepted: false, code: "bing_no_access" }]);
  bing.control({ submitError: 4 });
  expect((await submit(id)).errorCode).toBe("too_many");
  const asked = bing.asked.length;
  await submit(id);
  expect(bing.asked).toHaveLength(asked);
  await db.update(bingSource).set({ retryAt: null }).where(eq(bingSource.siteId, id));
  bing.control({ submitError: null, revoked: [KEY] });
  expect((await submit(id)).errorCode).toBe("bing_key_refused");
  expect(await state()).toBe("needs_attention");
  expect(await waitingFor(id, "bing")).toHaveLength(1);
  for (const table of [changeSubmission, runStep, bingSource]) expect(JSON.stringify(await db.select().from(table))).not.toContain(KEY);
});

it("[F8.4] Bing is told nothing until an admin switches it on, and disconnecting switches it off", async () => {
  const site = await withBing();
  const signedInAs = async (role: "admin" | "member") => {
    const by = { id: await newMember(), sessionId: randomBytes(8).toString("hex") };
    await db.update(user).set({ role }).where(eq(user.id, by.id));
    await db.insert(session).values({ id: by.sessionId, token: by.sessionId, userId: by.id, expiresAt: new Date(Date.now() + HOUR), updatedAt: new Date() });
    return by;
  };
  const [admin, member] = [await signedInAs("admin"), await signedInAs("member")];
  const since = async () => (await db.select().from(bingSource).where(eq(bingSource.siteId, site.id)))[0].submitSince;
  expect(await switchBing(site.id, false, admin)).toEqual({ ok: true });
  await changed(site, "/oferta");
  expect(await waitingFor(site.id, "bing")).toEqual([]);
  expect(await switchBing(site.id, true, member)).toEqual({ ok: false, error: "unauthorized" });
  expect(await since()).toBeNull();
  expect(await switchBing(site.id, true, admin)).toEqual({ ok: true });
  expect(await since()).toBeInstanceOf(Date);
  await disconnectBing(site.id, admin);
  expect(await since()).toBeNull();
  expect(await switchBing(site.id, true, admin)).toEqual({ ok: false, error: "bing_not_connected" });
});

it("[F8.3] what was left waiting is tried again after six hours, and otherwise the sitemap is read the next morning", async () => {
  const site = await withIndexNow();
  const { id } = site;
  await db.delete(runPlan).where(eq(runPlan.siteId, id));
  index.control({ status: 503 });
  await changed(site, "/oferta");
  await submit(id);
  await planSubmissions();
  expect((await planOf(id))!.getTime()).toBeGreaterThan(Date.now() + 5.9 * HOUR);
  expect((await planOf(id))!.getTime()).toBeLessThan(Date.now() + 6.1 * HOUR);
  await db.delete(runPlan).where(eq(runPlan.siteId, id));
  index.control({ status: 200 });
  await submit(id);
  await submitSoon(id);
  expect(await planOf(id)).toBeUndefined();
  await planSubmissions();
  // The zone of a test site has noon now: its next eight in the morning is about twenty hours away.
  expect((await planOf(id))!.getTime()).toBeGreaterThan(Date.now() + 18 * HOUR);
});
