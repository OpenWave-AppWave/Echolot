import { asc, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { answer, answerReading, appSetting, firm, modelCall, providerError, question, questionSet, run, runStep, site, topic } from "@/platform/db/schema";
import { executeRun } from "@/platform/runs/execute-run";
import { FAKE_KEY, MODEL, startFakeModels } from "@/test/openrouter/server";
import { asked, newMember, newSite } from "@/test/sites";
import { bankOf, keepQuestion, topicsOf } from "./sets";
import { sortQuestions } from "./sort";
import { addTopics, sortByRules } from "./topics";

const model = await startFakeModels();
vi.stubEnv("OPENROUTER_TEST_URL", model.url);
vi.stubEnv("OPENROUTER_API_KEY", FAKE_KEY);
const chooseModel = async (reading: unknown) => {
  const value = JSON.stringify({ sealed: null, reading, writing: null });
  await db.insert(appSetting).values({ name: "openrouter", value }).onConflictDoUpdate({ target: appSetting.name, set: { value } });
};
beforeEach(async () => {
  model.control({ reset: true });
  await db.delete(providerError);
  await db.delete(site);
  await chooseModel(MODEL);
});
afterAll(async () => {
  await model.close();
  await db.$client.end();
});

async function confirmed() {
  const memberId = await newMember();
  const { id: siteId } = await newSite(`${memberId}.example`, { brand: "Serwis Kowalski", confirmedAt: new Date(), confirmedBy: memberId, city: "Kraków", services: ["naprawa ekspresu"] });
  return { siteId, memberId };
}
const found = (siteId: string, ...questions: string[]) => db.transaction((tx) => addTopics(tx, siteId, "pl", questions.map((one) => ({ question: one, source: "people_also_ask" as const, sourceText: one }))));
/** Rows as they are before anything sorted them. */
const unsorted = (siteId: string, questions: string[]) => db.insert(topic).values(questions.map((one, i) => ({ siteId, key: `k${i}`, question: one, subject: "other" as const, source: "people_also_ask" as const, sourceText: one, createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)) })));
const scopes = async (siteId: string) => Object.fromEntries((await db.select().from(topic).where(eq(topic.siteId, siteId))).map(({ question: text, scope }) => [text, scope]));
const correctedAt = async (siteId: string) => (await db.select().from(site).where(eq(site.id, siteId)))[0].correctedAt;
async function startRun(siteId: string) {
  const [{ id }] = await db.insert(run).values({ siteId, kind: "questions" }).returning();
  return id;
}
async function sort(runId: string) {
  await executeRun(runId, { questions: [sortQuestions([])] }, new AbortController().signal, { tries: 2, firstPauseMs: 1 });
  const [{ status, errorCode }] = await db.select().from(runStep).where(eq(runStep.runId, runId));
  return errorCode ? `${status} ${errorCode}` : status;
}
const sent = () => model.asked.map(({ messages }) => JSON.parse(messages[1].content.slice(messages[1].content.indexOf("{"), messages[1].content.lastIndexOf("}") + 1)).questions as { question: string }[]);
const onRecord = (siteId: string, name: string) => db.insert(firm).values({ siteId, name, host: `${name.toLowerCase().replaceAll(" ", "-")}.example`, reason: "seen" }).returning();
/** An answer of an assistant that recommended these firms. */
async function recommended(siteId: string, ...names: string[]) {
  const runId = await startRun(siteId);
  await db.update(run).set({ status: "done" }).where(eq(run.id, runId));
  const [set] = await db.insert(questionSet).values({ siteId, version: 1 }).returning();
  const [{ id: questionId }] = await db.insert(question).values(await asked(siteId, set.id, 1, "Kto naprawi ekspres?")).returning();
  const [{ id: answerId }] = await db.insert(answer).values({ siteId, runId, questionId, platform: "chatgpt", origin: "app", repetition: 1, attempt: 1, state: "valid", basis: "searched", text: "Tekst", language: "pl", answeredAt: new Date() }).returning();
  await db.insert(answerReading).values({ siteId, answerId, runId, model: "example/reader", promptVersion: 1, madeWith: "x", treatment: "not_named", recommended: names.map((name) => ({ name, quote: name })) });
}

describe("[U.3] only questions of the firm's customers are worked on", () => {
  it("sorts by rules when a question is added, and leaves a name only an assistant gave to the model", async () => {
    const { siteId } = await confirmed();
    await onRecord(siteId, "Rywal");
    await recommended(siteId, "Ekspres Plus", "Oferteo.pl");
    await found(siteId, "Ile kosztuje naprawa ekspresu?", "Ile zarabia serwisant ekspresów?", "Czy Ekspres Plus naprawia ekspresy?", "Czy Rywal naprawia ekspresy?", "Czy naprawa ekspresu z Oferteo jest dobra?", "Jaka jest pogoda w Krakowie?");
    expect(await scopes(siteId)).toMatchObject({
      "Ile kosztuje naprawa ekspresu?": "price",
      "Ile zarabia serwisant ekspresów?": "salary",
      "Czy Ekspres Plus naprawia ekspresy?": null,
      "Czy Rywal naprawia ekspresy?": "other_firm",
      "Czy naprawa ekspresu z Oferteo jest dobra?": "service",
      "Jaka jest pogoda w Krakowie?": null,
    });
    // A result shows what is not set aside; the bank keeps them all.
    expect((await bankOf(siteId)).filter(({ aside }) => aside).map(({ question: text }) => text).sort()).toEqual(["Czy Rywal naprawia ekspresy?", "Ile zarabia serwisant ekspresów?"]);
    expect(await topicsOf(siteId)).toHaveLength(7);
  });

  it("sends the model only what the rules cannot tell, 30 to a request, and records what each cost", async () => {
    const { siteId } = await confirmed();
    await unsorted(siteId, [...Array.from({ length: 60 }, (_, i) => `Co z kawą numer ${i}?`), "Jaka będzie pogoda?", "Ile kosztuje naprawa ekspresu?", "Oddzwonicie pod 600 100 200?"]);
    const runId = await startRun(siteId);
    expect(await sort(runId)).toBe("done");
    expect(sent().map((questions) => questions.length)).toEqual([30, 30, 1]);
    expect(JSON.stringify(sent())).not.toMatch(/600 100 200|Ile kosztuje/);
    const calls = await db.select().from(modelCall).where(eq(modelCall.siteId, siteId)).orderBy(asc(modelCall.createdAt));
    expect(calls.map(({ job, cost }) => [job, Number(cost) > 0])).toEqual(Array(3).fill(["sort_questions", true]));
    const rows = await db.select().from(topic).where(eq(topic.siteId, siteId));
    const of = (text: string) => rows.find((one) => one.question === text)!;
    expect(of("Jaka będzie pogoda?")).toMatchObject({ scope: "off_topic", scopeCallId: calls[2].id });
    expect(of("Co z kawą numer 0?")).toMatchObject({ scope: "service", scopeCallId: calls[0].id });
    expect(of("Ile kosztuje naprawa ekspresu?")).toMatchObject({ scope: "price", scopeCallId: null });
    expect(of("Oddzwonicie pod 600 100 200?").scope).toBe("personal");
    expect(await correctedAt(siteId)).toBeInstanceOf(Date);
  });

  it("without a model leaves them unsorted, says the step is incomplete, and the run goes on", async () => {
    await chooseModel(null);
    const { siteId } = await confirmed();
    await unsorted(siteId, ["Jaka będzie pogoda?", "Ile kosztuje naprawa ekspresu?"]);
    expect(await sort(await startRun(siteId))).toBe("failed incomplete");
    expect(await scopes(siteId)).toEqual({ "Jaka będzie pogoda?": null, "Ile kosztuje naprawa ekspresu?": "price" });
    expect(model.asked).toHaveLength(0);
  });

  it("after a worker dies before the verdicts are stored, uses the answers already paid for", async () => {
    const { siteId } = await confirmed();
    await unsorted(siteId, Array.from({ length: 31 }, (_, i) => `Co z kawą numer ${i}?`));
    const runId = await startRun(siteId);
    const [{ id: runStepId }] = await db.insert(runStep).values({ runId, position: 0, key: "sort_questions" }).returning();
    const step = sortQuestions([]);
    const context = { siteId, runId, runStepId, parameters: {}, signal: new AbortController().signal };
    await step.run("sort", context);
    const store = await step.run("sort", context);
    await db.transaction(async (tx) => void (await store!(tx)));
    expect(sent().map((questions) => questions.length)).toEqual([30, 1]);
    expect(Object.values(await scopes(siteId))).toEqual(Array(31).fill("service"));
  });

  it("keeps what a member brought back, whatever the rules and the model say later", async () => {
    const { siteId, memberId } = await confirmed();
    await found(siteId, "Jaka będzie pogoda?", "Ile zarabia serwisant?");
    await sort(await startRun(siteId));
    expect(await scopes(siteId)).toEqual({ "Jaka będzie pogoda?": "off_topic", "Ile zarabia serwisant?": "salary" });
    await db.update(site).set({ correctedAt: null }).where(eq(site.id, siteId));
    for (const { id } of await topicsOf(siteId)) expect(await keepQuestion(siteId, memberId, id)).toEqual({ ok: true });
    expect(await correctedAt(siteId)).toBeInstanceOf(Date);
    await sortByRules();
    await sort(await startRun(siteId));
    await found(siteId, "Ile zarabia serwisant?");
    expect(await scopes(siteId)).toEqual({ "Jaka będzie pogoda?": "kept", "Ile zarabia serwisant?": "kept" });
    expect((await topicsOf(siteId)).map(({ scopeBy, backAt }) => [scopeBy, !!backAt])).toEqual([[memberId, true], [memberId, true]]);
    const other = await confirmed();
    expect(await keepQuestion(other.siteId, memberId, (await topicsOf(siteId))[0].id)).toEqual({ ok: false, error: "topic_gone" });
  });

  it("sorts stored questions by rules once, and says when something was set aside", async () => {
    const { siteId } = await confirmed();
    await unsorted(siteId, ["Czy Ekspres Plus naprawia ekspresy?", "Jaka będzie pogoda?"]);
    await sortByRules();
    // Nothing is known of that firm yet, and the question names a service of ours.
    expect(await scopes(siteId)).toEqual({ "Czy Ekspres Plus naprawia ekspresy?": "service", "Jaka będzie pogoda?": null });
    expect(await correctedAt(siteId)).toBeNull();
    // A firm put on record since sets one aside.
    await onRecord(siteId, "Ekspres Plus");
    await sortByRules(siteId);
    expect((await scopes(siteId))["Czy Ekspres Plus naprawia ekspresy?"]).toBe("other_firm");
    const first = await correctedAt(siteId);
    expect(first).toBeInstanceOf(Date);
    await sortByRules();
    expect(await correctedAt(siteId)).toEqual(first);
    expect(model.asked).toHaveLength(0);
  });

  it("lets code set aside what the model had kept, and asks the model again once the reason is gone", async () => {
    const { siteId } = await confirmed();
    await found(siteId, "Jakie opinie ma Ekspres Plus?");
    await sort(await startRun(siteId));
    expect(await scopes(siteId)).toEqual({ "Jakie opinie ma Ekspres Plus?": "service" });
    const [{ id: firmId }] = await onRecord(siteId, "Ekspres Plus");
    await sortByRules(siteId);
    expect((await topicsOf(siteId))[0]).toMatchObject({ scope: "other_firm", scopeCallId: null });
    // Taken off the record: the name may still be another firm's, which only the model can tell.
    await db.update(firm).set({ until: new Date() }).where(eq(firm.id, firmId));
    await db.update(site).set({ correctedAt: null }).where(eq(site.id, siteId));
    await sortByRules(siteId);
    expect((await topicsOf(siteId))[0]).toMatchObject({ scope: null, backAt: expect.any(Date) });
    expect(await correctedAt(siteId)).toBeInstanceOf(Date);
    await sort(await startRun(siteId));
    expect(await scopes(siteId)).toEqual({ "Jakie opinie ma Ekspres Plus?": "service" });
  });

  it.each(["team", "customer"] as const)("brings back a question set aside that the %s then asks, and says the result changed", async (source) => {
    const { siteId, memberId } = await confirmed();
    await found(siteId, "Jaka będzie pogoda?");
    await sort(await startRun(siteId));
    await db.update(site).set({ correctedAt: null }).where(eq(site.id, siteId));
    await db.transaction((tx) => addTopics(tx, siteId, "pl", [{ question: "Jaka będzie pogoda?", source, sourceText: "Jaka będzie pogoda?", addedBy: memberId }]));
    expect((await topicsOf(siteId))[0]).toMatchObject({ scope: "kept", source, backAt: expect.any(Date) });
    expect(await correctedAt(siteId)).toBeInstanceOf(Date);
  });
});
