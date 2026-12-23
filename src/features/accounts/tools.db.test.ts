import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { accountEvent, appSetting, providerCall, providerError } from "@/platform/db/schema";
import { connection, monthCosts, removeLogin, resume } from "@/platform/providers/dataforseo";
import { FAKE_LOGIN, startFake } from "@/test/dataforseo/server";
import { newSite } from "@/test/sites";
import { must, person, signedIn, step } from "./fixtures";
import { askTool, saveDataforseo, skipTools, toolsWait } from "./tools";

const fake = await startFake();
beforeEach(async () => {
  vi.stubEnv("DATAFORSEO_TEST_URL", fake.url);
  vi.stubEnv("DATAFORSEO_LOGIN", undefined);
  vi.stubEnv("DATAFORSEO_PASSWORD", undefined);
  fake.control({ reset: true });
  await db.delete(providerError);
  await db.delete(appSetting);
});
afterAll(async () => {
  await fake.close();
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
  await db.delete(appSetting).where(eq(appSetting.name, "dataforseo_balance"));
  expect(await connection()).toMatchObject({ from: "server", balance: null });
  expect(await askTool()).toEqual({ ok: false, code: "credentials_refused" });
});

it("[S.3] resuming clears the reason that was seen, not one that came meanwhile", async () => {
  const admin = await person("admin");
  await db.insert(providerError).values({ provider: "dataforseo", code: "credentials_refused", pausedAt: new Date() });
  expect(await step(admin, (s) => resume(s, "no_balance"), { password: null })).toEqual({ ok: false, error: "pause_changed" });
  must(await step(admin, (s) => resume(s, "credentials_refused"), { password: null }));
  expect((await connection()).paused).toBeNull();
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
