import { generateKeyPairSync } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { accountEvent, appSetting, modelCall, modelCheck, providerCall, providerError } from "@/platform/db/schema";
import { connection, monthCosts, removeLogin, resume } from "@/platform/providers/dataforseo";
import * as openrouter from "@/platform/providers/openrouter";
import { readingLimit, saveReadingLimit } from "@/platform/runs/reading-limit";
import { FAKE_LOGIN, startFake } from "@/test/dataforseo/server";
import { FAKE_KEY, MODEL, SMALL, startFakeModels } from "@/test/openrouter/server";
import { FAKE_CLIENT, startFakeGoogle } from "@/test/google/server";
import { passedCheck } from "@/test/model-check";
import { newSite } from "@/test/sites";
import { googleConnection, removeOauthClient, removeServiceAccount } from "@/platform/providers/google";
import { must, person, signedIn, step } from "./fixtures";
import { askOpenrouter, askTool, resumeDataforseo, resumeOpenrouter, saveDataforseo, saveGoogleClient, saveGoogleKey, saveOpenrouter, skipTools, toolsWait } from "./tools";

const fake = await startFake();
const models = await startFakeModels();
const google = await startFakeGoogle();
beforeEach(async () => {
  vi.stubEnv("DATAFORSEO_TEST_URL", fake.url);
  vi.stubEnv("DATAFORSEO_LOGIN", undefined);
  vi.stubEnv("DATAFORSEO_PASSWORD", undefined);
  vi.stubEnv("OPENROUTER_TEST_URL", models.url);
  vi.stubEnv("OPENROUTER_API_KEY", undefined);
  fake.control({ reset: true });
  models.control({ reset: true });
  vi.stubEnv("GOOGLE_TEST_URL", google.url);
  google.control({ reset: true });
  await db.delete(providerError);
  await db.delete(appSetting);
  await db.delete(modelCheck);
});
afterAll(async () => {
  // Every run of another file would start with it.
  await db.delete(appSetting).where(eq(appSetting.name, "reading_limit"));
  await fake.close();
  await models.close();
  await google.close();
  await db.$client.end();
});

it("[K.1] stores credentials that work, sealed, and tells who did it; work that stood still goes on", async () => {
  const admin = await person("admin");
  await db.insert(providerError).values({ provider: "dataforseo", code: "not_connected", pausedAt: new Date() });
  expect(await toolsWait()).toBe(true);
  must(await saveDataforseo(FAKE_LOGIN, await signedIn(admin), admin.password));
  expect(await toolsWait()).toBe(false);
  const state = await connection();
  expect(state).toMatchObject({ from: "settings", stored: { by: "admin" }, paused: null, lastError: null, balance: { amount: expect.any(Number) } });
  const everything = JSON.stringify([state, await db.select().from(appSetting), await db.select().from(accountEvent)]);
  for (const secret of [FAKE_LOGIN.password, Buffer.from(`${FAKE_LOGIN.login}:${FAKE_LOGIN.password}`).toString("base64")]) expect(everything).not.toContain(secret);
  expect(await db.select({ type: accountEvent.type }).from(accountEvent).where(eq(accountEvent.actorId, admin.id))).toEqual([{ type: "tool_saved" }]);
  expect(fake.sent).toEqual([]);
});

it("[K.1] wrong ones, a member, and a wrong own password store nothing", async () => {
  const [admin, member] = [await person("admin"), await person("member", "member")];
  expect(await saveDataforseo({ ...FAKE_LOGIN, password: "no" }, await signedIn(admin), admin.password)).toEqual({ ok: false, error: "tool_refused", detail: "credentials_refused" });
  expect(await saveDataforseo(FAKE_LOGIN, await signedIn(member), member.password)).toEqual({ ok: false, error: "unauthorized" });
  expect(await saveDataforseo(FAKE_LOGIN, await signedIn(admin), "not mine")).toEqual({ ok: false, error: "wrong_password" });
  for (const work of [removeLogin, skipTools, (s: Parameters<typeof resume>[0]) => resume(s, "no_balance")]) expect(await step(member, work, { password: null })).toEqual({ ok: false, error: "unauthorized" });
  expect(await db.$count(appSetting)).toBe(0);
});

it("[K.2] skipping is remembered, also after the tool is removed; removing forgets the login and the balance", async () => {
  const admin = await person("admin");
  must(await step(admin, skipTools, { password: null }));
  must(await step(admin, skipTools, { password: null }));
  expect(await toolsWait()).toBe(false);
  must(await saveDataforseo(FAKE_LOGIN, await signedIn(admin), admin.password));
  must(await step(admin, removeLogin));
  expect(await connection()).toMatchObject({ from: null, stored: null, balance: null });
  expect(await db.$count(appSetting, inArray(appSetting.name, ["dataforseo", "dataforseo_balance"]))).toBe(0);
  expect(await toolsWait()).toBe(false);
});

it("credentials on the server win, and are checked for the page", async () => {
  const admin = await person("admin");
  must(await saveDataforseo(FAKE_LOGIN, await signedIn(admin), admin.password));
  vi.stubEnv("DATAFORSEO_LOGIN", FAKE_LOGIN.login);
  vi.stubEnv("DATAFORSEO_PASSWORD", "wrong");
  // A balance read a moment ago with the other credentials proves nothing about these.
  expect(await connection()).toMatchObject({ from: "server", balance: { amount: 32.95 } });
  expect(await askTool()).toMatchObject({ ok: false, code: "credentials_refused" });
});

it("[S.3] resuming clears the reason that was seen, not one that came meanwhile", async () => {
  const admin = await person("admin");
  await db.insert(providerError).values({ provider: "dataforseo", code: "credentials_refused", pausedAt: new Date() });
  expect(await step(admin, (s) => resume(s, "no_balance"), { password: null })).toEqual({ ok: false, error: "pause_changed" });
  must(await step(admin, (s) => resume(s, "credentials_refused"), { password: null }));
  expect((await connection()).paused).toBeNull();
});

it("[S.3] resuming asks the provider first: while the reason is still there, it stays", async () => {
  const admin = await person("admin");
  must(await saveDataforseo(FAKE_LOGIN, await signedIn(admin), admin.password));
  await db.insert(providerError).values({ provider: "dataforseo", code: "no_balance", pausedAt: new Date() });
  fake.control({ balance: 0 });
  expect(await resumeDataforseo(await signedIn(admin), "no_balance")).toEqual({ ok: false, error: "tool_refused", detail: "no_balance" });
  expect((await connection()).paused).toMatchObject({ code: "no_balance" });
  vi.stubEnv("DATAFORSEO_LOGIN", FAKE_LOGIN.login);
  vi.stubEnv("DATAFORSEO_PASSWORD", "wrong");
  expect(await resumeDataforseo(await signedIn(admin), "no_balance")).toEqual({ ok: false, error: "tool_refused", detail: "credentials_refused" });
  expect((await connection()).paused).toMatchObject({ code: "no_balance" });
  vi.stubEnv("DATAFORSEO_LOGIN", undefined);
  vi.stubEnv("DATAFORSEO_PASSWORD", undefined);
  fake.control({ balance: 5 });
  must(await resumeDataforseo(await signedIn(admin), "no_balance"));
  expect(await connection()).toMatchObject({ paused: null, balance: { amount: 5 } });
});

it("a pause tells when it began, not when the last error came", async () => {
  vi.stubEnv("DATAFORSEO_LOGIN", FAKE_LOGIN.login);
  vi.stubEnv("DATAFORSEO_PASSWORD", FAKE_LOGIN.password);
  const [began, last] = [new Date("2026-12-20T08:00:00Z"), new Date("2026-12-22T08:00:00Z")];
  await db.insert(providerError).values({ provider: "dataforseo", code: "no_balance", pausedAt: began, at: last });
  expect(await connection()).toMatchObject({ paused: { at: began }, lastError: { at: last } });
});

it("a call that was not taken counts once the provider charged it all the same", async () => {
  const { id: siteId } = await newSite("charged-later.example");
  const released = { endpoint: "google_results", mode: "queue", siteId, shared: false, parameters: {}, state: "released", settledAt: new Date() } as const;
  await db.insert(providerCall).values([{ ...released, askKey: "a", cost: "0" }, { ...released, askKey: "b", cost: "0.5" }]);
  expect((await monthCosts()).sites.find((site) => site.siteId === siteId)).toMatchObject({ calls: 1, unknown: 0, cost: expect.stringMatching(/^0\.50*$/) });
});

it("a cost nobody knows is no data, for its site and in the total", async () => {
  const { id: siteId } = await newSite("no-cost.example");
  await db.insert(providerCall).values({ endpoint: "google_results", mode: "live", siteId, askKey: "u", shared: false, parameters: {}, state: "unknown", settledAt: new Date() });
  const costs = await monthCosts();
  expect(costs.complete).toBe(false);
  expect(costs.sites.find((site) => site.siteId === siteId)).toMatchObject({ cost: null, unknown: 1, calls: 1 });
});

it("the costs of 100,000 calls are counted in under a second", async () => {
  const { id: siteId } = await newSite("many-calls.example");
  const before = await monthCosts();
  await db.execute(`insert into provider_call (endpoint, mode, site_id, ask_key, shared, parameters, state, cost, read_at, settled_at)
    select 'google_results', 'live', '${siteId}', 'k' || i, false, '{}', 'done', 0.0012, now(), now() from generate_series(1, 100000) i`);
  await db.execute("analyze provider_call");
  const start = performance.now();
  const costs = await monthCosts();
  expect(performance.now() - start).toBeLessThan(1000);
  expect(Number(costs.total) - Number(before.total)).toBeCloseTo(120, 4);
  expect(costs.sites.find((site) => site.siteId === siteId)).toMatchObject({ calls: 100_000 });
  expect(await db.$count(providerCall, eq(providerCall.siteId, siteId))).toBe(100_000);
});

const choice = { reading: MODEL.id, writing: null };
/** Another dated name of the same model. */
const RENAMED = "anthropic/claude-sonnet-5.6-20270101";

it("[K.1] stores a key and models that answer, the key sealed, and tells who did it; work that stood still goes on", async () => {
  const admin = await person("admin");
  await passedCheck(MODEL);
  await db.insert(providerError).values({ provider: "openrouter", code: "not_connected", pausedAt: new Date() });
  must(await saveOpenrouter({ key: FAKE_KEY, ...choice, writing: SMALL.id }, await signedIn(admin), admin.password));
  expect(await toolsWait()).toBe(false);
  const state = await openrouter.connection();
  expect(state).toMatchObject({ from: "settings", stored: { by: "admin", key: true }, reading: MODEL, writing: SMALL, paused: null, lastError: null });
  expect(models.asked.map(({ model }) => model)).toEqual([MODEL.id, SMALL.id]);
  expect(await askOpenrouter()).toEqual({ ok: true, left: 12.5 });
  const everything = JSON.stringify([state, await db.select().from(appSetting), await db.select().from(accountEvent), await db.select().from(modelCall)]);
  expect(everything).not.toContain(FAKE_KEY);
  expect(await db.select({ type: accountEvent.type, detail: accountEvent.detail }).from(accountEvent).where(eq(accountEvent.actorId, admin.id))).toEqual([{ type: "tool_saved", detail: "openrouter" }]);
});

it("[K.1] a refused key or model, a member and a wrong own password store nothing, and what worked still works", async () => {
  const [admin, member] = [await person("admin"), await person("member", "member")];
  const by = await signedIn(admin);
  expect(await saveOpenrouter(choice, by, admin.password)).toEqual({ ok: false, error: "tool_refused", detail: "not_connected" });
  expect(await saveOpenrouter({ key: "invented-wrong", ...choice }, by, admin.password)).toEqual({ ok: false, error: "tool_refused", detail: "key_refused" });
  expect(await saveOpenrouter({ key: FAKE_KEY, reading: "example/keeps-data", writing: null }, by, admin.password)).toEqual({ ok: false, error: "tool_refused", detail: "model_unavailable", model: "example/keeps-data" });
  expect(await saveOpenrouter({ key: FAKE_KEY, ...choice }, by, admin.password)).toEqual({ ok: false, error: "tool_refused", detail: "model_not_checked", model: MODEL.id });
  // Nothing was paid so far.
  expect(models.asked).toEqual([]);
  await passedCheck(MODEL);
  models.control({ replies: [{ status: 503 }] });
  expect(await saveOpenrouter({ key: FAKE_KEY, ...choice }, by, admin.password)).toEqual({ ok: false, error: "tool_refused", detail: "no_private_provider", model: MODEL.id });
  expect(await saveOpenrouter({ key: FAKE_KEY, ...choice }, await signedIn(member), member.password)).toEqual({ ok: false, error: "unauthorized" });
  expect(await saveOpenrouter({ key: FAKE_KEY, ...choice }, by, "not mine")).toEqual({ ok: false, error: "wrong_password" });
  expect(await db.$count(appSetting)).toBe(0);
  expect(await db.$count(providerError)).toBe(0);
  must(await saveOpenrouter({ key: FAKE_KEY, ...choice }, by, admin.password));
  expect(await saveOpenrouter({ key: "invented-wrong", reading: SMALL.id, writing: null }, by, admin.password)).toMatchObject({ detail: "key_refused" });
  expect(await openrouter.connection()).toMatchObject({ from: "settings", reading: MODEL });
});

it("[K.1] a model alone is changed without the password and is asked first; the key stays", async () => {
  const admin = await person("admin");
  await passedCheck(MODEL);
  await passedCheck(SMALL);
  must(await saveOpenrouter({ key: FAKE_KEY, ...choice }, await signedIn(admin), admin.password));
  must(await saveOpenrouter({ reading: SMALL.id, writing: null }, await signedIn(admin), ""));
  expect((await openrouter.current())).toMatchObject({ key: FAKE_KEY, reading: SMALL });
  expect(models.asked.at(-1)?.model).toBe(SMALL.id);
  // A key from the server wins, and the models are still chosen here.
  vi.stubEnv("OPENROUTER_API_KEY", FAKE_KEY);
  must(await saveOpenrouter(choice, await signedIn(admin), ""));
  expect(await openrouter.connection()).toMatchObject({ from: "server", reading: MODEL });
});

it("[K.2] removing forgets the key, keeps the models, and does not bring the first screen back", async () => {
  const admin = await person("admin");
  await passedCheck(MODEL);
  must(await saveOpenrouter({ key: FAKE_KEY, ...choice }, await signedIn(admin), admin.password));
  must(await step(admin, openrouter.removeKey));
  expect(await openrouter.connection()).toMatchObject({ from: null, stored: { key: false }, reading: MODEL });
  expect(JSON.stringify(await db.select().from(appSetting))).toContain('\\"sealed\\":null');
  expect(await askOpenrouter()).toBeNull();
  expect(await toolsWait()).toBe(false);
});

it("[S.3] resuming the model checks the key, its limit and the name of the model first, for free", async () => {
  const admin = await person("admin");
  await passedCheck(MODEL);
  must(await saveOpenrouter({ key: FAKE_KEY, ...choice }, await signedIn(admin), admin.password));
  models.control({ reset: true, left: 0 });
  await db.insert(providerError).values({ provider: "openrouter", code: "key_limit", pausedAt: new Date() });
  const resumed = async (seen: string) => resumeOpenrouter(await signedIn(admin), seen);
  expect(await resumed("key_limit")).toMatchObject({ detail: "key_limit" });
  models.control({ keyStatus: 401 });
  expect(await resumed("key_limit")).toMatchObject({ detail: "key_refused" });
  models.control({ canonical: RENAMED });
  expect(await resumed("key_limit")).toMatchObject({ detail: "model_changed", model: MODEL.id });
  models.control({});
  expect(await resumed("no_credits")).toEqual({ ok: false, error: "pause_changed" });
  expect((await openrouter.connection()).paused).toMatchObject({ code: "key_limit" });
  must(await resumed("key_limit"));
  expect((await openrouter.connection()).paused).toBeNull();
  expect(models.asked).toEqual([]);
});

it("[L.1] a model that another one answers for is not resumed but saved again, and then works under its new name", async () => {
  const admin = await person("admin");
  await passedCheck(MODEL);
  must(await saveOpenrouter({ key: FAKE_KEY, ...choice }, await signedIn(admin), admin.password));
  models.control({ canonical: RENAMED });
  await db.insert(providerError).values({ provider: "openrouter", code: "model_changed", pausedAt: new Date() });
  expect(await resumeOpenrouter(await signedIn(admin), "model_changed")).toMatchObject({ detail: "model_changed" });
  // Under another dated name it is another model, so it is checked anew.
  expect(await saveOpenrouter(choice, await signedIn(admin), "")).toMatchObject({ detail: "model_not_checked" });
  await passedCheck({ ...MODEL, canonical: RENAMED });
  must(await saveOpenrouter(choice, await signedIn(admin), ""));
  expect(await openrouter.connection()).toMatchObject({ reading: { canonical: RENAMED }, paused: null });
  // One that left the list has to be replaced.
  await db.update(appSetting).set({ value: JSON.stringify({ sealed: null, reading: { ...MODEL, id: "example/left" }, writing: null }) }).where(eq(appSetting.name, "openrouter"));
  vi.stubEnv("OPENROUTER_API_KEY", FAKE_KEY);
  expect(await resumeOpenrouter(await signedIn(admin), "model_changed")).toMatchObject({ detail: "model_unavailable", model: "example/left" });
});

it("[L.3] a model is saved for reading only when its newest check with today's instructions found enough agreement", async () => {
  const by = await signedIn(await person("admin"));
  vi.stubEnv("OPENROUTER_API_KEY", FAKE_KEY);
  const save = (reading: string, writing: string | null = null) => saveOpenrouter({ reading, writing }, by, "");
  await passedCheck(MODEL, { promptVersion: 1 });
  await passedCheck(MODEL, { state: "failed", code: "no_credits", enough: null, result: null });
  await passedCheck(SMALL);
  expect(await save(MODEL.id)).toMatchObject({ detail: "model_not_checked", model: MODEL.id });
  await passedCheck(MODEL, { startedAt: new Date(Date.now() - 60_000) });
  await passedCheck(MODEL, { enough: false });
  expect(await save(MODEL.id)).toEqual({ ok: false, error: "tool_refused", detail: "model_below_threshold", model: MODEL.id });
  expect(models.asked).toEqual([]);
  // The writing model reads nothing that is counted.
  must(await save(SMALL.id, MODEL.id));
  // One that was saved before there were checks goes on working.
  await db.delete(modelCheck);
  must(await save(SMALL.id));
  expect(await openrouter.current()).toMatchObject({ reading: SMALL, writing: null });
});

it("[K.1] the key is saved alone, without a paid question; then a model is checked and saved, and another key keeps it", async () => {
  const admin = await person("admin");
  const by = await signedIn(admin);
  expect(await saveOpenrouter({ reading: null, writing: null }, by, "")).toMatchObject({ detail: "model_not_chosen" });
  expect(await saveOpenrouter({ key: "invented-wrong", reading: null, writing: null }, by, admin.password)).toMatchObject({ detail: "key_refused" });
  expect(await saveOpenrouter({ key: FAKE_KEY, reading: null, writing: null }, by, "not mine")).toMatchObject({ error: "wrong_password" });
  must(await saveOpenrouter({ key: FAKE_KEY, reading: null, writing: null }, by, admin.password));
  expect(await openrouter.connection()).toMatchObject({ from: "settings", reading: null, writing: null });
  expect(models.asked).toEqual([]);
  await passedCheck(MODEL);
  must(await saveOpenrouter({ ...choice, writing: SMALL.id }, by, ""));
  must(await saveOpenrouter({ key: FAKE_KEY, reading: null, writing: null }, by, admin.password));
  expect(await openrouter.current()).toMatchObject({ key: FAKE_KEY, reading: MODEL, writing: SMALL });
});

it("[K.1] a model saved while another key is checked is kept", async () => {
  const admin = await person("admin");
  const by = await signedIn(admin);
  await db.insert(appSetting).values({ name: "openrouter", value: JSON.stringify({ sealed: null, reading: MODEL, writing: null }) });
  models.control({ reset: true, slowKeyMs: 500 });
  const saving = saveOpenrouter({ key: FAKE_KEY, reading: null, writing: null }, by, admin.password);
  await vi.waitFor(() => expect(models.paths).toContain("/api/v1/key"));
  must(await step<object>(admin, async (s) => {
    await openrouter.saveConnection(s, { reading: SMALL, writing: MODEL });
    return { ok: true };
  }, { password: null }));
  must(await saving);
  expect(await openrouter.current()).toMatchObject({ key: FAKE_KEY, reading: SMALL, writing: MODEL });
});

it("[L.3] a saved model that is gone is replaced by one that was checked, and the work goes on", async () => {
  const admin = await person("admin");
  await db.insert(appSetting).values({ name: "openrouter", value: JSON.stringify({ sealed: null, reading: { ...MODEL, id: "example/left" }, writing: null }) });
  await db.insert(providerError).values({ provider: "openrouter", code: "no_private_provider", pausedAt: new Date() });
  vi.stubEnv("OPENROUTER_API_KEY", FAKE_KEY);
  const by = await signedIn(admin);
  expect(await saveOpenrouter({ reading: SMALL.id, writing: null }, by, "")).toMatchObject({ detail: "model_not_checked" });
  await passedCheck(SMALL);
  must(await saveOpenrouter({ reading: SMALL.id, writing: null }, by, ""));
  expect(await openrouter.connection()).toMatchObject({ reading: SMALL, paused: null });
});

it("[K.1] the Google key and client are checked for free, stored sealed, and only the address is told", async () => {
  const [admin, member] = [await person("admin"), await person("member", "member")];
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  const file = JSON.stringify({ type: "service_account", client_email: "echolot@example.iam.gserviceaccount.com", private_key: privateKey });
  expect(await saveGoogleKey("{}", await signedIn(admin), admin.password)).toEqual({ ok: false, error: "tool_refused", detail: "key_file_invalid" });
  google.control({ keyGone: true });
  expect(await saveGoogleKey(file, await signedIn(admin), admin.password)).toEqual({ ok: false, error: "tool_refused", detail: "google_key_refused" });
  google.control({ keyGone: false });
  expect(await saveGoogleKey(file, await signedIn(member), member.password)).toEqual({ ok: false, error: "unauthorized" });
  expect(await saveGoogleClient({ ...FAKE_CLIENT, secret: "invented-wrong" }, await signedIn(admin), admin.password)).toEqual({ ok: false, error: "tool_refused", detail: "google_client_refused" });
  expect(await db.$count(appSetting)).toBe(0);

  expect(await toolsWait()).toBe(true);
  must(await saveGoogleKey(file, await signedIn(admin), admin.password));
  must(await saveGoogleClient(FAKE_CLIENT, await signedIn(admin), admin.password));
  expect(await toolsWait()).toBe(false);
  const state = await googleConnection();
  expect(state).toMatchObject({ account: { from: "settings", name: "echolot@example.iam.gserviceaccount.com" }, client: { from: "settings", name: FAKE_CLIENT.id } });
  const everything = JSON.stringify([state, await db.select().from(appSetting), await db.select().from(accountEvent)]);
  for (const secret of [privateKey.slice(40, 80), FAKE_CLIENT.secret]) expect(everything).not.toContain(secret);

  // A key on the server wins.
  vi.stubEnv("GOOGLE_SERVICE_ACCOUNT", file.replace("echolot@", "server@"));
  expect((await googleConnection()).account).toMatchObject({ from: "server", name: "server@example.iam.gserviceaccount.com" });
  // So does one that cannot be read: what is saved here would not be used.
  vi.stubEnv("GOOGLE_SERVICE_ACCOUNT", "not a key file");
  expect((await googleConnection()).account).toMatchObject({ from: "server", name: null });
  vi.stubEnv("GOOGLE_SERVICE_ACCOUNT", undefined);
  must(await step(admin, removeServiceAccount));
  must(await step(admin, removeOauthClient));
  expect(await googleConnection()).toMatchObject({ account: { from: null, stored: null }, client: { from: null, stored: null } });
});

it("[K.2] without a Google key only Google is off", async () => {
  expect(await googleConnection()).toMatchObject({ account: { from: null, name: null }, client: { from: null } });
  const admin = await person("admin");
  must(await saveDataforseo(FAKE_LOGIN, await signedIn(admin), admin.password));
  expect((await connection()).from).toBe("settings");
});

it("[U.5] reading may cost 1.00 USD until an admin says otherwise, and only an admin does, within bounds", async () => {
  const [admin, member] = [await person("admin"), await person("member", "member")];
  expect(await readingLimit()).toBe(1);
  const save = (by: typeof admin, limit: number) => step(by, (s) => saveReadingLimit(s, limit), { password: null });
  expect(await save(member, 2)).toEqual({ ok: false, error: "unauthorized" });
  for (const limit of [0, -1, 0.001, 1001, NaN, Infinity]) expect(await save(admin, limit)).toEqual({ ok: false, error: "limit_out_of_range" });
  expect(await readingLimit()).toBe(1);
  must(await save(admin, 2.5));
  must(await save(admin, 0.75));
  expect(await readingLimit()).toBe(0.75);
  expect(await db.select({ value: appSetting.value, by: appSetting.updatedById }).from(appSetting)).toEqual([{ value: "0.75", by: admin.id }]);
});
