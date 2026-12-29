import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { appSetting, bingSource, finding, guideStep, indexNow, logAlive, logDay, logSource, panelConfirmation, run, runStep, session, siteSource, user } from "@/platform/db/schema";
import { newMember, newSite } from "@/test/sites";
import { saveStepAction } from "./actions/step";
import { doneOf, factsOf, offeredFor, savedStep, saveStep } from "./state";

const web = vi.hoisted(() => ({ member: null as { user: { id: string; role: string }; session: { id: string } } | null }));
vi.mock("@/platform/auth/session", () => ({
  requireMember: async () => {
    if (!web.member) throw new Error("not signed in");
    return web.member;
  },
}));

afterAll(async () => {
  await db.$client.end();
});

async function signIn(role: "admin" | "member") {
  const [id, sessionId] = [await newMember(), randomUUID()];
  await db.update(user).set({ role }).where(eq(user.id, id));
  await db.insert(session).values({ id: sessionId, token: randomUUID(), userId: id, expiresAt: new Date(Date.now() + 3_600_000), updatedAt: new Date() });
  web.member = { user: { id, role }, session: { id: sessionId } };
  return id;
}

const host = () => `${randomUUID().slice(0, 8)}.example`;
const site = async (values: Parameters<typeof newSite>[1] = {}) => (await newSite(host(), values)).id;
const none = { listingFound: false };

it("[U.14] the step is kept for each website apart, and once for the instance", async () => {
  await signIn("admin");
  const [one, other] = [await site(), await site()];
  expect(await savedStep("bing", one)).toBe(1);
  expect(await saveStepAction(one, "bing", 3)).toEqual({ ok: true });
  expect(await saveStepAction(one, "bing", 2)).toEqual({ ok: true });
  expect([await savedStep("bing", one), await savedStep("bing", other), await savedStep("indexnow", one)]).toEqual([2, 1, 1]);
  await saveStep("openrouter", null, 2);
  await saveStep("openrouter", null, 3);
  expect(await savedStep("openrouter", null)).toBe(3);
  expect((await db.select().from(guideStep).where(eq(guideStep.guide, "openrouter"))).length).toBe(1);
});

it("a step is not saved past five, for no website, by nobody, or by a member for the instance", async () => {
  await signIn("member");
  const id = await site();
  expect(await saveStepAction(id, "bing", 6)).toEqual({ ok: false, error: "generic" });
  expect(await saveStepAction(null, "bing", 2)).toEqual({ ok: false, error: "generic" });
  expect(await saveStepAction(id, "openrouter", 2)).toEqual({ ok: false, error: "generic" });
  expect(await saveStepAction(null, "openrouter", 2)).toEqual({ ok: false, error: "unauthorized" });
  expect(await saveStepAction(randomUUID(), "bing", 2)).toEqual({ ok: false, error: "site_gone" });
  web.member = null;
  await expect(saveStepAction(id, "bing", 2)).rejects.toThrow();
  expect(await savedStep("bing", id)).toBe(1);
});

it("[U.14] a connection that was taken away is not done, and says that it worked once", async () => {
  const id = await site();
  expect(await doneOf("search_console", id, none)).toEqual({ done: false });
  await db.insert(siteSource).values({ siteId: id, kind: "gsc", state: "connected", lastSuccessAt: new Date() });
  expect(await doneOf("search_console", id, none)).toEqual({ done: true });
  expect((await doneOf("analytics", id, none)).done).toBe(false);
  await db.update(siteSource).set({ state: "needs_attention" }).where(eq(siteSource.siteId, id));
  expect(await doneOf("search_console", id, none)).toEqual({ done: false, why: "broken" });
  await db.update(siteSource).set({ state: "not_connected" }).where(eq(siteSource.siteId, id));
  expect(await doneOf("search_console", id, none)).toEqual({ done: false, why: "gone" });

  await db.insert(bingSource).values({ siteId: id, siteUrl: "https://example.com/" });
  await db.insert(siteSource).values({ siteId: id, kind: "bing", state: "not_connected" });
  expect(await doneOf("bing", id, none)).toEqual({ done: false, why: "gone" });

  // A file that was read is not a server that sends.
  await db.insert(logDay).values({ siteId: id, day: "2026-01-01", receivedAt: new Date() });
  expect(await doneOf("logs_wordpress", id, none)).toEqual({ done: false });
  expect(await doneOf("logs_server", id, none)).toEqual({ done: false });
  await db.insert(logSource).values({ siteId: id, kind: "server", tokenHash: randomUUID(), heartbeatAt: new Date() });
  await db.insert(logAlive).values({ siteId: id, hour: new Date() });
  expect(await doneOf("logs_server", id, none)).toEqual({ done: true });
  expect(await doneOf("logs_wordpress", id, none)).toEqual({ done: false });
  await db.update(logSource).set({ kind: "wordpress" }).where(eq(logSource.siteId, id));
  expect(await doneOf("logs_wordpress", id, none)).toEqual({ done: true });
  // Revoked: the sender is gone, what it sent stays.
  await db.delete(logSource).where(eq(logSource.siteId, id));
  expect(await doneOf("logs_server", id, none)).toEqual({ done: false, why: "gone" });

  await db.insert(indexNow).values({ siteId: id, key: "invented-key-of-a-test", enabledAt: new Date(), checkedAt: new Date() });
  expect((await doneOf("indexnow", id, none)).done).toBe(true);
  await db.update(indexNow).set({ problem: "indexnow_file_missing" }).where(eq(indexNow.siteId, id));
  expect(await doneOf("indexnow", id, none)).toEqual({ done: false, why: "broken" });
  await db.update(indexNow).set({ problem: null, enabledAt: null }).where(eq(indexNow.siteId, id));
  expect(await doneOf("indexnow", id, none)).toEqual({ done: false, why: "gone" });
});

it("[U.14] Cloudflare is done by a person's confirmation, the listing by the last reading, and no key is no tool", async () => {
  const [id, by] = [await site(), await newMember()];
  expect(await doneOf("cloudflare", id, none)).toEqual({ done: false });
  await db.insert(panelConfirmation).values({ siteId: id, setting: "cloudflare", by });
  expect(await doneOf("cloudflare", id, none)).toMatchObject({ done: true, confirmed: { by: "Ola" } });
  expect((await doneOf("google_listing", id, { listingFound: true })).done).toBe(true);
  // Other files of the run may have saved theirs.
  await db.delete(appSetting).where(inArray(appSetting.name, ["openrouter", "dataforseo", "google_oauth"]));
  for (const guide of ["openrouter", "dataforseo", "google_client"] as const) expect((await doneOf(guide, null, none)).done).toBe(false);
});

it("[U.15] only the tutorials that fit the website are offered", async () => {
  const offered = async (values: Parameters<typeof site>[0], admin = false, id?: string) => offeredFor(await factsOf(id ?? (await site(values)), false), admin);
  const unknown = await offered({});
  expect(unknown).toEqual(["search_console", "analytics", "bing", "logs_server", "logs_wordpress", "indexnow"]);
  expect(await offered({ platform: "nextjs" })).not.toContain("logs_wordpress");
  expect(await offered({ platform: "wordpress" })).not.toContain("logs_server");
  expect(await offered({ businessType: "local_service", city: "Kraków", locationCode: 1011419 })).toContain("google_listing");
  expect(await offered({}, true)).toEqual(expect.arrayContaining(["openrouter", "dataforseo", "google_client"]));

  const behind = await site();
  const judged = async (at: Date) => {
    const [{ id: runId }] = await db.insert(run).values({ siteId: behind, kind: "test", status: "done", createdAt: at }).returning({ id: run.id });
    await db.insert(runStep).values({ runId, position: 1, key: "judge_access", status: "done" });
    return runId;
  };
  const runId = await judged(new Date(Date.now() - 60_000));
  await db.insert(finding).values({ siteId: behind, runId, stage: 3, strength: "strong", receiver: "report", code: "cloudflare_training", evidence: "needs_access", missingAccess: "cloudflare" });
  expect(await offered({}, false, behind)).toContain("cloudflare");
  // The website has moved: the newest audit finds no Cloudflare.
  await judged(new Date());
  expect(await offered({}, false, behind)).not.toContain("cloudflare");
});
