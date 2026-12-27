import { desc, eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { estimateOf, zeroStanding } from "@/features/answers/server";
import { db } from "@/platform/db/client";
import { answer, answerReading, appSetting, run, runScore, site, sourceDomain } from "@/platform/db/schema";
import { executeRun } from "@/platform/runs/execute-run";
import { answered } from "@/test/answered";
import { FAKE_LOGIN, startFake } from "@/test/dataforseo/server";
import { FAKE_KEY, MODEL, SMALL, startFakeModels } from "@/test/openrouter/server";
import { RUNS } from "./runs";

const data = await startFake();
const model = await startFakeModels();
for (const [name, value] of Object.entries({ DATAFORSEO_TEST_URL: data.url, WEBSITES_TEST_URL: data.url, OPENROUTER_TEST_URL: model.url, OPENROUTER_API_KEY: FAKE_KEY, DATAFORSEO_LOGIN: FAKE_LOGIN.login, DATAFORSEO_PASSWORD: FAKE_LOGIN.password })) vi.stubEnv(name, value);
// What another file left behind would take the address of this site.
beforeEach(() => db.delete(site));
afterAll(async () => {
  await db.delete(site);
  await db.delete(sourceDomain);
  await Promise.all([data.close(), model.close()]);
  await db.$client.end();
});

const RIGHT = "W Krakowie polecam Serwis Kowalski. Naprawa ekspresu kosztuje tam 250 zł.";
const OTHER = "Polecam Serwis Nowak.";
const readWith = async (reading: typeof MODEL) => {
  const value = JSON.stringify({ sealed: null, reading, writing: null });
  await db.insert(appSetting).values({ name: "openrouter", value }).onConflictDoUpdate({ target: appSetting.name, set: { value } });
};
const look = (runId: string, registry = RUNS) => executeRun(runId, registry, new AbortController().signal, { tries: 2, firstPauseMs: 1 });
async function analysed(siteId: string, parameters: Record<string, unknown> = {}) {
  const [{ id }] = await db.insert(run).values({ siteId, kind: "analysis", parameters }).returning();
  await look(id);
  return id;
}

it("[L.2] a newer cycle changes nothing in how point zero is read again: the new reading, its score and its price are those of point zero", async () => {
  await readWith(MODEL);
  const { siteId, runId, ids: [first] } = await answered([{ text: RIGHT }, { platform: "gemini", text: OTHER }, { platform: "claude", text: "Polecam Ekspres Plus." }], { kind: "point_zero" });
  await db.update(run).set({ status: "queued" }).where(eq(run.id, runId));
  await look(runId, { point_zero: RUNS.analysis });
  const [{ questionSetId }] = await db.select().from(run).where(eq(run.id, runId));
  const [{ id: cycle }] = await db.insert(run).values({ siteId, kind: "cycle", status: "done", questionSetId }).returning();
  const [given] = await db.select().from(answer).where(eq(answer.id, first));
  const [{ id: newer }] = await db.insert(answer).values({ ...given, id: undefined, runId: cycle, text: OTHER }).returning();
  await readWith(SMALL);
  expect(await zeroStanding(siteId)).toMatchObject({ state: "due", done: 0, total: 3, zero: { id: runId } });
  expect((await estimateOf({ siteId, kind: "analysis", zero: true }))!.answers).toBe(3);
  const reread = await analysed(siteId, { zero: (await zeroStanding(siteId)).now });
  expect(await db.$count(answerReading, eq(answerReading.runId, reread))).toBe(3);
  expect(await db.$count(answerReading, eq(answerReading.answerId, newer))).toBe(0);
  expect((await zeroStanding(siteId)).state).toBe("ready");
  const [scored] = await db.select().from(runScore).where(eq(runScore.runId, runId)).orderBy(desc(runScore.version)).limit(1);
  expect(scored.inputs).toMatchObject({ readWith: { model: SMALL.id } });
  // The next ordinary analysis reads the answers of the cycle.
  const later = await analysed(siteId);
  expect((await db.select().from(answerReading).where(eq(answerReading.runId, later))).map(({ answerId }) => answerId)).toEqual([newer]);
});
