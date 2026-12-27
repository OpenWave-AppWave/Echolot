import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { analysisOf } from "@/features/answers/server";
import { gateOfRun, judgedRun } from "@/features/site-audit/server";
import { db } from "@/platform/db/client";
import { answer, answerReading, appSetting, fact, firm, page, phrase, providerCall, providerError, question, questionSet, run, runScore, runStep, site, sourceDomain, task, topic, websiteTurn } from "@/platform/db/schema";
import { collectOrders } from "@/platform/providers/dataforseo";
import { executeRun } from "@/platform/runs/execute-run";
import { FAKE_LOGIN, startFake } from "@/test/dataforseo/server";
import { FAKE_KEY, MODEL, startFakeModels } from "@/test/openrouter/server";
import { asked, newMember, newSite } from "@/test/sites";
import { editPage } from "@/test/websites/websites";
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
async function pointZero({ readingLimit, kind = "point_zero" }: { readingLimit?: string; kind?: "point_zero" | "cycle" } = {}) {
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
  const [{ id: runId, createdAt }] = await db.insert(run).values({ siteId, kind, questionSetId: set.id, readingLimit }).returning();
  return { siteId, set, runId, createdAt };
}

it("[F1.1] a full point zero without any access ends with five verdicts, a score, a bottleneck and dated figures", async () => {
  const { siteId, runId, createdAt } = await pointZero();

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
}, 120_000);

it("[W.R] [W3.7] [F5.G] [F8.7] [F9.6] a cycle measures everything again with the questions of point zero and is scored, and point zero stays as it was while the tasks follow the cycle", async () => {
  const { siteId, set, runId } = await pointZero();
  expect(await toTheEnd(runId)).toBe("done");
  const kept = async () => ({ analysis: await analysisOf(siteId, runId), scores: await db.select().from(runScore).where(eq(runScore.runId, runId)), gate: await gateOfRun(siteId, runId) });
  const before = await kept();
  // A month later: what the providers said then is not taken for today's, and one page is closed to search engines.
  await db.transaction(async (tx) => {
    // A record of a call never changes in the app: its trigger rests for this one statement.
    await tx.execute(sql`set local session_replication_role = replica`);
    await tx.update(providerCall).set({ readAt: sql`${providerCall.readAt} - interval '30 days'` });
  });
  editPage({ host: "ogrody.example", path: "/oferta/nasadzenia", from: "<h4>Rośliny</h4>", to: "<h4>Rośliny</h4><meta name='robots' content='noindex'>" });
  const [{ id: cycle }] = await db.insert(run).values({ siteId, kind: "cycle", questionSetId: set.id }).returning();
  expect(await toTheEnd(cycle).finally(() => editPage())).toBe("done");

  const asks = async (id: string) => new Set((await db.select().from(answer).where(and(eq(answer.runId, id), inArray(answer.state, ["valid", "none"])))).map(({ platform, questionId, country, city, language }) => [platform, questionId, country, city, language].join(" ")));
  expect((await asks(cycle)).size).toBeGreaterThan(0);
  expect(await asks(cycle)).toEqual(await asks(runId));
  expect(await db.$count(answerReading, eq(answerReading.runId, cycle))).toBeGreaterThan(0);
  const [scored] = await db.select().from(runScore).where(eq(runScore.runId, cycle));
  expect(scored).toMatchObject({ score: expect.any(Number), stages: { length: 5 } });

  // Every studied page is judged on its own.
  const { judged } = await judgedRun(siteId, cycle, "local_service");
  expect(await gateOfRun(siteId, cycle)).toMatchObject({ pages: 3 });
  expect(judged.access!.checks.find(({ code }) => code === "noindex")).toMatchObject({ state: "wrong", routes: [expect.stringContaining("/oferta/nasadzenia")] });
  // The listing was read again and stands beside the median of the others.
  expect(await db.$count(providerCall, and(eq(providerCall.endpoint, "listings"), inArray(providerCall.runStepId, db.select({ id: runStep.id }).from(runStep).where(eq(runStep.runId, cycle)))))).toBeGreaterThan(0);
  expect(judged.candidate!.checks.find(({ code }) => code === "reviews_below_median")).toMatchObject({ state: expect.stringMatching(/^(good|wrong)$/), details: { reviews: expect.any(Number), median: expect.any(Number) } });

  expect(await kept()).toEqual(before);
  expect(await db.select().from(task).where(and(eq(task.siteId, siteId), eq(task.matter, "noindex")))).toMatchObject([{ lastRunId: cycle, state: "open" }]);
}, 240_000);

it.each(["point_zero", "cycle"] as const)("[U.5] every step of a %s that asks a model waits at the limit of the run, and none ends without its answers", async (kind) => {
  const { siteId, runId } = await pointZero({ readingLimit: "0.01", kind });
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
