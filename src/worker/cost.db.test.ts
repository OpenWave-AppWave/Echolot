import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { analysisOf, estimateOf } from "@/features/answers/server";
import type { AdminStep } from "@/platform/auth/access";
import { PLATFORMS } from "@/platform/db/answer-kinds";
import { db } from "@/platform/db/client";
import { answer, answerReading, answerSource, answerStatement, appSetting, fact, firm, modelCall, page, providerError, question, questionSet, run, runStep, site, sourceDomain, topic, websiteTurn } from "@/platform/db/schema";
import { collectOrders } from "@/platform/providers/dataforseo";
import { executeRun } from "@/platform/runs/execute-run";
import { raiseReadingLimit } from "@/platform/runs/reading-limit";
import type { StepRegistry } from "@/platform/runs/steps";
import { FAKE_LOGIN, startFake } from "@/test/dataforseo/server";
import { CHEAP, FAKE_KEY, startFakeModels } from "@/test/openrouter/server";
import { asked, newMember, newSite } from "@/test/sites";
import { siteAt } from "@/test/websites/websites";
import { RUNS } from "./runs";

const data = await startFake();
const models = await startFakeModels();
for (const [name, value] of Object.entries({ DATAFORSEO_TEST_URL: data.url, WEBSITES_TEST_URL: data.url, OPENROUTER_TEST_URL: models.url, OPENROUTER_API_KEY: FAKE_KEY, DATAFORSEO_LOGIN: FAKE_LOGIN.login, DATAFORSEO_PASSWORD: FAKE_LOGIN.password })) vi.stubEnv(name, value);
beforeEach(async () => {
  data.control({ reset: true });
  models.control({ reset: true });
  for (const table of [providerError, site, websiteTurn, sourceDomain]) await db.delete(table);
  await db.delete(appSetting).where(eq(appSetting.name, "reading_limit"));
  const value = JSON.stringify({ sealed: null, reading: CHEAP, writing: null });
  await db.insert(appSetting).values({ name: "openrouter", value }).onConflictDoUpdate({ target: appSetting.name, set: { value } });
});
afterAll(async () => {
  await db.delete(site);
  await db.delete(sourceDomain);
  await Promise.all([data.close(), models.close()]);
  await db.$client.end();
});

/** Tokens of an answer of the model with its reasoning: the fake reads less out of an answer than a real one does. */
const TOKENS_OUT = 2000;
/** The answers are stored already, as the assistants gave them; every other step is the one the worker runs. */
const GIVEN: StepRegistry = { point_zero: RUNS.point_zero!.map((step) => (/^(ask_|prepare_answers$)/.test(step.key) ? { key: step.key, units: () => ["given"], run: async () => {} } : step)) };
const look = (runId: string) => executeRun(runId, GIVEN, new AbortController().signal, { tries: 2, firstPauseMs: 1 });

/** Different sentences of the length of a real text, without an amount and without a firm. */
const prose = (seed: string, length: number) => {
  let text = "";
  for (let i = 1; text.length < length; i++) text += `W przypadku ${seed}, punkt ${i}, warto porównać zakres prac, termin i sposób rozliczenia, a potem zapytać o opiekę po zakończeniu. `;
  return text.slice(0, length);
};
const pages = ["/", "/oferta/projekt", "/oferta/nasadzenia"];
for (const address of pages) {
  const own = siteAt("ogrody.example")!.pages[address];
  own.body = `${own.body}<section>${Array.from({ length: 12 }, (_, i) => `<p>${prose(`strony ${address} i tematu ${i}`, 2400)}</p>`).join("")}</section>`;
}

type Size = { brand: number; buying: number; informational: number };
/** A recognised site with a register of 308 rows, and a point zero that has its answers and reads them next. */
async function measured(size: Size, readingLimit?: string) {
  const by = await newMember();
  const { id: siteId } = await newSite("ogrody.example", { brand: "Ogrody Lipa", confirmedAt: new Date(), confirmedBy: by, businessType: "local_service", city: "Kraków", locationCode: 9000002, services: ["Projekt ogrodu", "Nasadzenia"] });
  await db.insert(page).values(pages.map((address) => ({ siteId, address, kind: address === "/" ? ("home" as const) : ("offer" as const), studied: true })));
  await db.insert(firm).values({ siteId, name: "Zieleń", host: "zielen.example", reason: "seen" });
  const owner = { siteId, source: "owner" as const, reference: "rozmowa", sourceDate: "2026-12-01" };
  // Its own statement, so that it stands first.
  await db.insert(fact).values({ ...owner, type: "price", subject: "Projekt ogrodu", value: "1500 zł brutto" });
  await db.insert(fact).values([
    ...Array.from({ length: 199 }, (_, i) => ({ ...owner, type: "price" as const, subject: `Nasadzenia, wariant ${i + 1}`, value: `${2000 + i} zł brutto` })),
    ...Array.from({ length: 108 }, (_, i) => ({ ...owner, type: "service" as const, value: `Pielęgnacja roślin w ogrodzie numer ${i + 1}, z dojazdem i opisem prac` })),
  ]);
  const [{ id: questionSetId }] = await db.insert(questionSet).values({ siteId, version: 1 }).returning();
  const questions: { id: string; basket: keyof Size }[] = [];
  for (const basket of (["brand", "buying", "informational"] as const).flatMap((one) => Array.from({ length: size[one] }, () => one))) questions.push({ basket, id: (await db.insert(question).values({ ...(await asked(siteId, questionSetId, questions.length + 1, `Pytanie numer ${questions.length + 1} o ogród?`)), basket }).returning())[0].id });
  await db.update(questionSet).set({ approvedAt: new Date(), approvedBy: by }).where(eq(questionSet.id, questionSetId));
  await db.insert(topic).values(Array.from({ length: 60 }, (_, i) => ({ siteId, key: `t${i}`, question: `Ile kosztuje ogród w wersji ${i + 1}?`, subject: "other" as const, source: "people_also_ask" as const, sourceText: "Ile kosztuje ogród?", scope: i < 30 ? ("price" as const) : null })));
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "point_zero", questionSetId, readingLimit }).returning();
  let count = 0;
  let named = 0;
  // Nine platforms; memory is asked about the firm only. Questions about the firm and of buyers go three times.
  for (const platform of PLATFORMS)
    for (const { id: questionId, basket } of questions)
      for (let repetition = 1; repetition <= (basket === "informational" ? 1 : 3) && (basket === "brand" || !platform.endsWith("_memory")); repetition++) {
        const at = count++;
        const isNamed = basket === "brand" || at % 4 === 0;
        // Of three answers with the firm, one gives an amount that is nowhere in the register.
        const about = isNamed ? `W Krakowie polecam Ogrody Lipa. Projekt ogrodu kosztuje tam ${named++ % 3 === 0 ? "77777" : "1500"} zł. ` : "";
        const [{ id: answerId }] = await db.insert(answer).values({ siteId, runId, questionId, platform, repetition, attempt: 1, origin: "app", state: "valid", basis: platform.endsWith("_memory") ? "memory" : "searched", language: "pl", answeredAt: new Date(), text: `${about}Warto spytać też Serwis Nowak. Na rynku płaci się średnio 300 zł za metr. ${prose(`odpowiedzi ${at}`, 3000)}` }).returning();
        await db.insert(answerSource).values([0, 1, 2].map((i) => ({ answerId, position: i + 1, url: `https://strona-${(at + i) % 60}.example/ogrody`, host: `strona-${(at + i) % 60}.example`, title: "Ogrody w mieście", cited: true })));
      }
  return { siteId, by, runId, count, named };
}
const callsOf = (runId: string) => db.select({ job: modelCall.job, unit: modelCall.unit, state: modelCall.state, cost: modelCall.cost, cached: modelCall.tokensCached }).from(modelCall).innerJoin(runStep, eq(runStep.id, modelCall.runStepId)).where(eq(runStep.runId, runId));
/** What a run has spent and what it holds for requests under way, at one moment. */
const taken = async (runId: string) => (await db.select({ usd: sql<number>`coalesce(sum(coalesce(${modelCall.cost}, ${modelCall.reserved})), 0)::float`, inFlight: sql<number>`(count(*) filter (where ${modelCall.state} = 'sending'))::int` }).from(modelCall).innerJoin(runStep, eq(runStep.id, modelCall.runStepId)).where(eq(runStep.runId, runId)))[0];
const inputOf = ({ messages }: (typeof models.asked)[number]) => JSON.stringify(messages[1].content);
const rowsIn = (one: (typeof models.asked)[number]) => inputOf(one).match(/\\"number\\":\d+,\\"type\\":\\"(?:price|service)\\",\\"subject\\"/g)?.length ?? 0;

it("[U.5] [U.6] [U.7] a measurement of 309 answers with a register of 308 rows is read for less than 1.00 USD without a cache", async () => {
  models.control({ always: { tokensOut: TOKENS_OUT } });
  const { siteId, runId, count, named } = await measured({ brand: 3, buying: 9, informational: 11 });
  expect(count).toBe(309);
  let status = "queued";
  for (let i = 0; i < 12 && !["done", "partial", "failed"].includes(status); i++) {
    await look(runId);
    await collectOrders();
    [{ status }] = await db.select({ status: run.status }).from(run).where(eq(run.id, runId));
  }
  const failed = await db.select({ key: runStep.key, code: runStep.errorCode }).from(runStep).where(and(eq(runStep.runId, runId), sql`${runStep.status} <> 'done'`));
  expect({ status, failed }).toEqual({ status: "done", failed: [] });

  // As many answers as are asked for, and each of them read.
  const { measured: { platforms } } = (await analysisOf(siteId, runId))!;
  expect([platforms.reduce((sum, one) => sum + one.asked, 0), platforms.reduce((sum, one) => sum + one.valid, 0)]).toEqual([309, 309]);
  const readings = await db.select().from(answerReading).where(eq(answerReading.runId, runId));
  expect([readings.length, readings.filter(({ problem }) => problem).length, readings.filter(({ slim }) => !slim).length]).toEqual([309, 0, named]);
  expect(named).toBeGreaterThan(309 / 3);

  // Every job of a measurement is in the sum.
  const calls = await callsOf(runId);
  const costs = Map.groupBy(calls, ({ job }) => job);
  expect([...costs.keys()].sort()).toEqual(["classify_source", "confirm_statement", "find_answers", "propose_card", "read_answer", "sort_questions"]);
  expect(calls.every(({ state, cost, cached }) => state === "done" && Number(cost) > 0 && cached === 0)).toBe(true);
  const sum = (these: typeof calls) => these.reduce((all, { cost }) => all + Number(cost), 0);
  expect(sum(calls)).toBeGreaterThan(0.3);
  // The app opens one page a second, so the test has only a few: it counts as if there were twenty.
  const cards = costs.get("propose_card")!;
  expect(sum(calls) + (20 - cards.length) * (sum(cards) / cards.length)).toBeLessThan(1);

  const to = (job: string) => models.asked.filter(({ response_format }) => response_format.json_schema.name === job);
  const isSlim = (one: (typeof models.asked)[number]) => "amounts" in (one.response_format.json_schema.schema.properties ?? {});
  const [slim, full] = [to("read_answer").filter(isSlim), to("read_answer").filter((one) => !isSlim(one))];
  expect([slim.length, full.length]).toEqual([309 - named, named]);
  expect(slim.some((one) => rowsIn(one) > 0 || inputOf(one).includes("our_firm"))).toBe(false);
  expect(Math.max(...full.map(rowsIn))).toBeLessThanOrEqual(60);
  expect(Math.min(...full.map(rowsIn))).toBeGreaterThan(1);
  // An amount that no row bears out is asked about once more, with the whole register.
  expect(to("confirm_statement").map(rowsIn)).toEqual(Array.from({ length: Math.ceil(named / 3) }, () => 308));
  expect(await db.$count(answerStatement, eq(answerStatement.verdict, "invented"))).toBe(Math.ceil(named / 3));

  // The next one is estimated from it, at what it did cost.
  const next = await estimateOf({ siteId, kind: "point_zero" });
  expect(next).toMatchObject({ answers: 309, isGuess: false, limit: 1 });
  expect(Math.abs(next!.usd! - sum(calls))).toBeLessThan(0.05 * sum(calls));
}, 300_000);

it("[U.5] with four questions under way, money spent and held together never passes the limit, and a higher one pays for nothing twice", async () => {
  const LIMIT = 0.05;
  models.control({ always: { tokensOut: TOKENS_OUT, slowMs: 15 } });
  const { siteId, by, runId, count } = await measured({ brand: 1, buying: 2, informational: 0 }, String(LIMIT));
  const seen: Awaited<ReturnType<typeof taken>>[] = [];
  let isOver = false;
  const watch = (async () => {
    while (!isOver) seen.push(await taken(runId));
  })();
  await look(runId).finally(() => (isOver = true));
  await watch;
  expect(Math.max(...seen.map(({ inFlight }) => inFlight))).toBe(4);
  expect(Math.max(...seen.map(({ usd }) => usd))).toBeLessThanOrEqual(LIMIT);
  // It came as near as one more question allows.
  expect((await taken(runId)).usd).toBeGreaterThan(LIMIT * 0.7);
  const step = async () => (await db.select({ status: runStep.status, code: runStep.errorCode }).from(runStep).where(and(eq(runStep.runId, runId), eq(runStep.key, "read_answers"))))[0];
  expect(await step()).toEqual({ status: "waiting", code: "reading_limit" });
  const before = await db.$count(answerReading, eq(answerReading.runId, runId));
  expect(before).toBeGreaterThan(0);
  expect(before).toBeLessThan(count);

  expect(await db.transaction((tx) => raiseReadingLimit({ tx, id: by } as AdminStep, { siteId, runId, limit: 1 }))).toEqual({ ok: true });
  await look(runId);
  expect(await step()).toEqual({ status: "done", code: null });
  expect(await db.$count(answerReading, eq(answerReading.runId, runId))).toBe(count);
  const units = (await callsOf(runId)).filter(({ job }) => job === "read_answer").map(({ unit }) => unit);
  expect([units.length, new Set(units).size]).toEqual([count, count]);
}, 120_000);
