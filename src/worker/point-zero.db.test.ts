import { and, eq, isNotNull } from "drizzle-orm";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { analysisOf } from "@/features/answers/server";
import { db } from "@/platform/db/client";
import { answer, answerReading, appSetting, fact, firm, page, phrase, providerError, question, questionSet, run, runScore, runStep, site, sourceDomain, task, topic, websiteTurn } from "@/platform/db/schema";
import { collectOrders } from "@/platform/providers/dataforseo";
import { executeRun } from "@/platform/runs/execute-run";
import { FAKE_LOGIN, startFake } from "@/test/dataforseo/server";
import { FAKE_KEY, MODEL, startFakeModels } from "@/test/openrouter/server";
import { asked, newMember, newSite } from "@/test/sites";
import { RUNS } from "./runs";

const data = await startFake();
const models = await startFakeModels();
for (const [name, value] of Object.entries({ DATAFORSEO_TEST_URL: data.url, WEBSITES_TEST_URL: data.url, OPENROUTER_TEST_URL: models.url, OPENROUTER_API_KEY: FAKE_KEY, DATAFORSEO_LOGIN: FAKE_LOGIN.login, DATAFORSEO_PASSWORD: FAKE_LOGIN.password })) vi.stubEnv(name, value);
beforeEach(async () => {
  data.control({ reset: true });
  models.control({ reset: true });
  for (const table of [providerError, site, websiteTurn, sourceDomain]) await db.delete(table);
  const value = JSON.stringify({ sealed: null, reading: MODEL, writing: null });
  await db.insert(appSetting).values({ name: "openrouter", value }).onConflictDoUpdate({ target: appSetting.name, set: { value } });
});
afterAll(async () => {
  await db.delete(site);
  await db.delete(sourceDomain);
  await Promise.all([data.close(), models.close()]);
  await db.$client.end();
});

/** What the provider queues parks a run; the collector takes it and the run goes on. */
async function toTheEnd(runId: string) {
  let status = "queued";
  for (let i = 0; i < 12 && !["done", "partial", "failed"].includes(status); i++) {
    await executeRun(runId, RUNS, new AbortController().signal, { tries: 2, firstPauseMs: 1 });
    await collectOrders();
    [{ status }] = await db.select({ status: run.status }).from(run).where(eq(run.id, runId));
    if (status === "running" || status === "waiting") await db.update(run).set({ status: "queued", resumeAt: null }).where(eq(run.id, runId));
  }
  return status;
}

/** A recognised site with an approved set and a point zero that nobody has begun. */
async function pointZero(readingLimit?: string) {
  const by = await newMember();
  const { id: siteId } = await newSite("ogrody.example", { brand: "Ogrody Lipa", confirmedAt: new Date(), confirmedBy: by, businessType: "local_service", city: "Kraków", locationCode: 9000002, services: ["Projekt ogrodu", "Nasadzenia"] });
  await db.insert(page).values(["/", "/oferta/projekt", "/oferta/nasadzenia"].map((address) => ({ siteId, address, kind: address === "/" ? ("home" as const) : ("offer" as const), studied: true })));
  await db.insert(firm).values({ siteId, name: "Zieleń", host: "zielen.example", reason: "seen" });
  await db.insert(fact).values({ siteId, type: "price", subject: "Projekt ogrodu", value: "1 500 zł brutto", source: "owner", reference: "rozmowa", sourceDate: "2026-12-01" });
  const months = Array.from({ length: 12 }, (_, i) => ({ year: 2026, month: i + 1, volume: 90 }));
  await db.insert(phrase).values(["projekt ogrodu cena", "projektant ogrodów", "zakładanie ogrodu", "ogród przed domem", "nasadzenia cena", "sadzenie drzew", "sadzenie żywopłotu", "rośliny na taras"].map((text) => ({ siteId, text, country: "PL", language: "pl", months, intent: "commercial" as const, origin: "suggested" as const, readAt: new Date() })));
  const [set] = await db.insert(questionSet).values({ siteId, version: 1 }).returning();
  for (const [i, basket] of (["brand", "buying"] as const).entries()) await db.insert(question).values({ ...(await asked(siteId, set.id, i + 1, basket === "brand" ? "Co wiesz o firmie Ogrody Lipa?" : "Kto w Krakowie zaprojektuje ogród?")), basket });
  await db.update(questionSet).set({ approvedAt: new Date(), approvedBy: by }).where(eq(questionSet.id, set.id));
  const [{ id: runId, createdAt }] = await db.insert(run).values({ siteId, kind: "point_zero", questionSetId: set.id, readingLimit }).returning();
  return { siteId, set, runId, createdAt };
}

it("[F1.1] a full point zero without any access ends with five verdicts, a score, a bottleneck and dated figures", async () => {
  const { siteId, set, runId, createdAt } = await pointZero();

  const status = await toTheEnd(runId);
  const unfinished = await db.select({ key: runStep.key, error: runStep.errorCode }).from(runStep).where(and(eq(runStep.runId, runId), isNotNull(runStep.errorCode), eq(runStep.status, "failed")));
  expect({ status, unfinished }).toEqual({ status: "done", unfinished: [] });

  const [scored] = await db.select().from(runScore).where(eq(runScore.runId, runId));
  const stages = scored.stages as { verdict: string | null; points: number | null }[];
  expect(stages).toHaveLength(5);
  for (const { verdict, points } of stages) expect([verdict, points]).toEqual([expect.any(String), expect.any(Number)]);
  expect(scored.score).toBeGreaterThan(0);
  expect(scored.bottleneck).toEqual(expect.any(Number));
  const { measured, figures } = (await analysisOf(siteId, runId))!;
  expect(measured.run.createdAt).toEqual(createdAt);
  expect(figures.filter(({ searched, memory }) => searched.state === "known" || memory.state === "known").length).toBeGreaterThanOrEqual(5);

  // A cycle asks the same questions again and only stores the answers.
  const shown = async () => ({ tasks: await db.select().from(task).orderBy(task.id), analysis: await analysisOf(siteId, runId), readings: await db.$count(answerReading), scores: await db.$count(runScore) });
  const before = await shown();
  const [{ id: cycle }] = await db.insert(run).values({ siteId, kind: "cycle", questionSetId: set.id }).returning();
  expect(await toTheEnd(cycle)).toBe("done");
  const stored = await db.select({ text: answer.text, callId: answer.callId }).from(answer).where(and(eq(answer.runId, cycle), eq(answer.state, "valid")));
  expect(stored.length).toBeGreaterThan(0);
  expect(stored.every(({ callId }) => callId)).toBe(true);
  expect(await shown()).toEqual(before);
}, 120_000);

it("[U.5] every step of a point zero that asks a model waits at the limit of the run, and none ends without its answers", async () => {
  const { siteId, runId } = await pointZero("0.01");
  await db.insert(topic).values({ siteId, key: "k", question: "Jaka będzie pogoda?", subject: "other", source: "people_also_ask", sourceText: "Jaka będzie pogoda?" });
  const stopped: string[] = [];
  for (let i = 0; i < 12; i++) {
    await executeRun(runId, RUNS, new AbortController().signal, { tries: 2, firstPauseMs: 1 });
    await collectOrders();
    // Those that wait are ended by hand, so that the ones after them get their turn.
    const at = and(eq(runStep.runId, runId), eq(runStep.status, "waiting"));
    stopped.push(...(await db.select().from(runStep).where(at)).map(({ key, errorCode }) => `${key} ${errorCode}`));
    await db.update(runStep).set({ status: "done", errorCode: null }).where(at);
  }
  expect(stopped.sort()).toEqual(["find_answers", "propose_cards", "read_answers", "sort_questions", "type_hosts", "type_sources"].map((key) => `${key} reading_limit`));
  expect(models.asked).toEqual([]);
  expect(await db.$count(providerError)).toBe(0);
}, 120_000);
