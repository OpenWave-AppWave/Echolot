import { randomBytes } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import en from "../../../messages/en.json";
import { db } from "@/platform/db/client";
import { bingSource, changeSubmission, indexNow, rawResponse, runPlan, runStep, session, siteChange, sitemapAddress, siteSource, user } from "@/platform/db/schema";
import { newMember } from "@/test/sites";
import { disconnectBing } from "./access";
import { bing, changed, files, HOUR, index, KEY, newPages, planOf, sent, setupOf, signal, sitemap, submit, told, withBing, withFile, withIndexNow } from "./fixtures";
import { makeKey, submitAll, switchBing, switchOff, switchOn } from "./indexnow";
import { countWaiting, planSubmissions, submissionsOf, submitSoon, waitingFor } from "./submissions";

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

it("[F8.3] a change in the very millisecond in which the channel was switched on is told", async () => {
  const site = await withIndexNow();
  await changed(site, "/oferta", (await setupOf(site.id)).enabledAt!);
  expect(await waitingFor(site.id, "indexnow")).toMatchObject([{ url: site.at("/oferta") }]);
});

it("[Q.5] a page of which only the date is new is told to nobody", async () => {
  const site = await withIndexNow();
  await db.insert(siteChange).values({ siteId: site.id, pageId: site.pageId["/oferta"], at: new Date(), field: "date", before: "2026-12-01", after: "2026-12-02", planned: false });
  expect(await countWaiting(site.id, "indexnow")).toBe(0);
  await changed(site, "/oferta");
  expect(await waitingFor(site.id, "indexnow")).toMatchObject([{ url: site.at("/oferta") }]);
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
  expect(await countWaiting(id, "indexnow")).toBe(3);
  await submit(id);
  expect(await countWaiting(id, "indexnow")).toBe(0);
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
  expect((await submissionsOf(id)).bing.source).toMatchObject({ quotaDay: 1, quotaReadAt: expect.any(Date) });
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

const kept = async (siteId: string) => (await db.select().from(rawResponse).where(eq(rawResponse.siteId, siteId)).orderBy(rawResponse.createdAt)).filter(({ about }) => about?.report === "submission").map(({ body, about }) => ({ source: about!.source, ...(JSON.parse(gunzipSync(body).toString()) as { status: number }) }));

it("[C10] [F8.4] a submission that was sent and not answered is not called refused, on both channels, and goes again", async () => {
  const [site, other] = [await withIndexNow(), await withBing({ breaks: true })];
  await changed(site, "/oferta");
  await changed(other, "/oferta");
  index.control({ breaks: true });
  for (const [{ id }, channel] of [[site, "indexnow"], [other, "bing"]] as const) {
    expect((await submit(id)).errorCode).toBe("no_answer");
    expect((await submissionsOf(id)).last).toMatchObject([{ channel, accepted: false, isKnown: false }]);
    expect(await countWaiting(id, channel)).toBe(1);
  }
  index.control({ reset: true, status: 503 });
  await submit(site.id);
  expect((await submissionsOf(site.id)).last).toMatchObject([{ accepted: false, isKnown: true }]);
  index.control({ reset: true });
  await submit(site.id);
  expect(await countWaiting(site.id, "indexnow")).toBe(0);
});

it("[C10] [F8.4] the raw answer of every try is kept, also when the row of a refused one was replaced", async () => {
  const site = await withIndexNow();
  await changed(site, "/oferta");
  for (const status of [503, 502, 200]) {
    index.control({ status });
    await submit(site.id);
  }
  expect(await kept(site.id)).toEqual([503, 502, 200].map((status) => ({ source: "indexnow", status, body: "" })));
  expect((await told(site.id)).map(({ rawResponseId }) => rawResponseId)).toEqual([expect.any(String)]);
  const other = await withBing({ answers: { SubmitUrlBatch: {} } });
  await changed(other, "/oferta");
  expect((await submit(other.id)).errorCode).toBe("not_understood");
  expect(await countWaiting(other.id, "bing")).toBe(1);
  bing.control({ answers: {} });
  await submit(other.id);
  expect(await kept(other.id)).toMatchObject([{ source: "bing", status: 200, body: '{"d":{}}' }, { source: "bing", status: 200, body: '{"d":null}' }]);
});

it("[F8.4] Bing with the website under another address is not switched on, and one that no longer matches is asked nothing and hides nothing", async () => {
  const site = await withBing();
  const { id, host } = site;
  await changed(site, "/oferta");
  await db.update(bingSource).set({ siteUrl: `https://${host.slice(4)}/` }).where(eq(bingSource.siteId, id));
  await submit(id);
  expect(bing.asked).toEqual([]);
  expect((await submissionsOf(id)).bing).toMatchObject({ matches: false, waiting: 1 });
  const by = { id: await newMember(), sessionId: randomBytes(8).toString("hex") };
  await db.update(user).set({ role: "admin" }).where(eq(user.id, by.id));
  await db.insert(session).values({ id: by.sessionId, token: by.sessionId, userId: by.id, expiresAt: new Date(Date.now() + HOUR), updatedAt: new Date() });
  expect(await switchBing(id, false, by)).toEqual({ ok: true });
  expect(await switchBing(id, true, by)).toEqual({ ok: false, error: "bing_mismatch" });
  expect((await submissionsOf(id)).bing.source!.submitSince).toBeNull();
});
