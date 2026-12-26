import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, it } from "vitest";
import type { Platform, SourceType, Treatment } from "@/platform/db/answer-kinds";
import { db } from "@/platform/db/client";
import { answer, answerReading, answerSource, answerStatement, finding, question, questionSet, run, runPlatform, runScore, site, siteProbe, sourceDomain, statementDecision, task } from "@/platform/db/schema";
import { reportOf } from "@/features/answers/server";
import { asked, newMember, newSite } from "@/test/sites";
import { rescore, scoreStep } from "./steps";
import { type Deps, scoring } from "./store";

const register = (more: Partial<Awaited<ReturnType<Deps["registerOf"]>>> = {}): Deps => ({ registerOf: async () => ({ isBuilt: true, findings: [], ...more }) });
beforeEach(async () => {
  await db.delete(site);
  await db.delete(sourceDomain);
});
afterAll(async () => {
  await db.delete(site);
  await db.delete(sourceDomain);
  await db.$client.end();
});

const HELD = { valid: 3, read: 3, wrong: 0, ownCited: 1, searched: 1, onSite: [], disagreements: 0 };
const SAID = { type: "price" as const, quote: "naprawa ekspresu za 199 zł", value: "199 zł" };
type Given = { basket: "brand" | "buying"; platform: Platform; treatment?: Treatment; hosts?: string[]; said?: true };
const GIVEN: Given[] = [
  { basket: "brand", platform: "chatgpt", hosts: ["example.com", "dziwny.example.pl"], said: true },
  { basket: "buying", platform: "gemini", hosts: ["katalog.example.pl"] },
  { basket: "brand", platform: "chatgpt_memory", treatment: "unknown" },
];
/** A run of a local firm whose answers were collected and read. */
async function measured({ given = GIVEN, held = HELD, memory = true }: { given?: Given[]; held?: Record<string, unknown>; memory?: boolean } = {}) {
  const by = await newMember();
  const { id: siteId } = await newSite("example.com", { brand: "Serwis Kowalski", city: "Kraków", services: ["Naprawa ekspresu"], confirmedAt: new Date(), confirmedBy: by });
  const [set] = await db.insert(questionSet).values({ siteId, version: 1 }).returning();
  const ids = { brand: "", buying: "" };
  for (const [i, basket] of (["brand", "buying"] as const).entries()) [{ id: ids[basket] }] = await db.insert(question).values({ ...(await asked(siteId, set.id, i + 1, `Pytanie numer ${i + 1}?`)), basket }).returning();
  await db.update(questionSet).set({ approvedAt: new Date(), approvedBy: by }).where(eq(questionSet.id, set.id));
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "point_zero", status: "done", questionSetId: set.id }).returning();
  await db.insert(runPlatform).values((["chatgpt", "gemini", "chatgpt_memory"] as const).map((platform) => ({ runId, platform, language: "pl", ...(platform.endsWith("_memory") && !memory ? { state: "not_asked" as const, reason: "no_model" } : { state: "ready" as const }) })));
  const answers: string[] = [];
  for (const { basket, platform, treatment = "described", hosts = [], said } of given) {
    const text = `W Krakowie polecam Serwis Kowalski, ${SAID.quote}.`;
    const [{ id }] = await db.insert(answer).values({ siteId, runId, questionId: ids[basket], platform, origin: platform.endsWith("_memory") ? "model" : "app", repetition: 1, attempt: 1, state: "valid", basis: platform.endsWith("_memory") ? "memory" : "searched", text, language: "pl", answeredAt: new Date() }).returning();
    answers.push(id);
    if (hosts.length) await db.insert(answerSource).values(hosts.map((host, i) => ({ answerId: id, position: i + 1, url: `https://${host}/strona`, host, title: null, cited: true })));
    const [{ id: readingId }] = await db.insert(answerReading).values({ siteId, answerId: id, runId, model: "example/reader", promptVersion: 1, madeWith: "one", refused: false, treatment, quote: null, recommended: [{ name: "Serwis Kowalski", quote: "Serwis Kowalski" }] }).returning();
    if (said) await db.insert(answerStatement).values({ readingId, position: 1, priceOf: "firm", verdict: "invented", ...SAID });
  }
  const types: [string, SourceType | null][] = [["dziwny.example.pl", null], ["katalog.example.pl", "directory"]];
  await db.insert(sourceDomain).values(types.map(([host, type]) => ({ host, type, typedBy: "model" as const })));
  await db.insert(siteProbe).values({ siteId, runId, kind: "content", address: "answers", facts: held, at: new Date() });
  return { by, siteId, runId, answers };
}
const scores = (runId: string) => db.select().from(runScore).where(eq(runScore.runId, runId)).orderBy(runScore.version);
const gateOf = async (runId: string) => (await scores(runId)).at(-1)!.gate;

it("[F1.G] a run with its answers read has its figures, facts, sources and questions, and lacks only what it did not measure", async () => {
  const { siteId, runId } = await measured();
  await rescore(siteId, register());
  // The cited website itself has no kind, and a host that nobody could name was looked at. Without a page there are no stages.
  expect((await gateOf(runId)).filter((one) => !one.startsWith("stage_"))).toEqual(["score", "bottleneck"]);
  // The kind of one host is not known yet.
  await db.delete(sourceDomain).where(eq(sourceDomain.host, "katalog.example.pl"));
  await rescore(siteId, register());
  expect(await gateOf(runId)).toContain("sources");
});

it("[F1.G] a model that was asked from memory and gave nothing is missing, one that nobody asked is not", async () => {
  const searched = GIVEN.slice(0, 2);
  const lost = await measured({ given: searched });
  await rescore(lost.siteId, register());
  expect(await gateOf(lost.runId)).toContain("metric_models_remember");
  await db.delete(site);
  await db.delete(sourceDomain);
  const unasked = await measured({ given: searched, memory: false });
  await rescore(unasked.siteId, register());
  expect(await gateOf(unasked.runId)).not.toContain("metric_models_remember");
});

it("a run keeps the question set it asked, also when a newer one is approved", async () => {
  const { by, siteId, runId } = await measured();
  const [next] = await db.insert(questionSet).values({ siteId, version: 2 }).returning();
  await db.insert(question).values(await asked(siteId, next.id, 1, "Nowe pytanie?"));
  await db.update(questionSet).set({ approvedAt: new Date(), approvedBy: by }).where(eq(questionSet.id, next.id));
  await rescore(siteId, register());
  expect((await scores(runId)).at(-1)!.inputs).toMatchObject({ questionSet: 1 });
});

it("[R.14] a corrected statement and a closed contradiction reach the stages and the tasks", async () => {
  const wrong = { ...SAID, subject: null, known: null, answers: 1 };
  const { by, siteId, runId, answers } = await measured({ held: { ...HELD, wrong: 1, sought: [wrong], onSite: [{ ...wrong, page: "/oferta", rawId: null, sentence: "Naprawa 199 zł.", named: true }], disagreements: 2 } });
  await db.insert(finding).values({ siteId, runId, stage: 4, strength: "strong", receiver: "task", code: "answer_from_page", evidence: "hypothesis", confirmedBy: "another_measurement", details: { wrong: ["199 zł"], services: [""], types: ["price"], at: ["/oferta"], routes: ["/oferta"] } });
  const price = async () => (await db.select().from(task).where(and(eq(task.siteId, siteId), eq(task.matter, "price_truth"))))[0];
  const unread = async () => ((await scores(runId)).at(-1)!.stages as { unread: string[]; missing: string[] }[])[3];
  await rescore(siteId, register({ isBuilt: false }));
  expect(await price()).toMatchObject({ state: "open", goneAt: null });
  expect((await unread()).unread).toEqual(expect.arrayContaining(["facts_disagree"]));

  const { key } = (await reportOf(siteId, runId))!.answers.find(({ id }) => id === answers[0])!.statements[0];
  await db.insert(statementDecision).values({ answerId: answers[0], statement: key, verdict: "correct", by });
  await rescore(siteId, register());
  expect((await price()).goneAt).toBeInstanceOf(Date);
  expect((await unread()).unread).not.toEqual(expect.arrayContaining(["facts_disagree"]));
});

it("two that count one run at once store one version after the other", async () => {
  const { siteId, runId } = await measured();
  const first = await scoring(siteId, runId, register());
  await db.update(site).set({ businessType: "local_service" }).where(eq(site.id, siteId));
  const second = await scoring(siteId, runId, register());
  for (const store of [first, second]) await db.transaction(store!);
  expect((await scores(runId)).map(({ version, inputs }) => [version, inputs.businessType])).toEqual([[1, null], [2, "local_service"]]);
});

it("a count that began earlier and ends later does not overwrite a newer one", async () => {
  const { siteId, runId } = await measured();
  const first = await scoring(siteId, runId, register());
  await db.update(site).set({ businessType: "local_service" }).where(eq(site.id, siteId));
  const second = await scoring(siteId, runId, register());
  for (const store of [second, first]) await db.transaction(store!);
  expect((await scores(runId)).map(({ inputs }) => inputs.businessType)).toEqual(["local_service"]);
});

it("a count of an older run does not take away the score of the run that was counting", async () => {
  const { siteId, runId } = await measured();
  const [{ id: newer }] = await db.insert(run).values({ siteId, kind: "trial", status: "running" }).returning({ id: run.id });
  const current = await scoring(siteId, newer, register());
  const older = await scoring(siteId, runId, register());
  for (const store of [older, current]) await db.transaction(store!);
  expect(await scores(newer)).toHaveLength(1);
});

it("[W8c] a later reading of its answers leaves point zero the score it has, and a correction by a person changes it", async () => {
  const { by, siteId, runId, answers } = await measured();
  const step = async (own: string, deps: Deps) => {
    const store = await scoreStep([], deps).run("score", { siteId, runId: own, runStepId: own, parameters: {}, signal: new AbortController().signal });
    await db.transaction(async (tx) => void (await store!(tx)));
  };
  await step(runId, register({ isBuilt: false }));
  const before = await scores(runId);
  const [{ id: later }] = await db.insert(run).values({ siteId, kind: "analysis", status: "running", createdAt: new Date(Date.now() + 60_000) }).returning({ id: run.id });
  for (const answerId of answers) await db.insert(answerReading).values({ siteId, answerId, runId: later, model: "example/newer", promptVersion: 2, madeWith: "two", refused: false, treatment: "not_named", quote: null, recommended: [], readAt: new Date(Date.now() + 60_000) });
  await db.delete(sourceDomain);
  await step(later, register());
  expect(await scores(runId)).toEqual(before);

  const { key } = (await reportOf(siteId, runId, true))!.answers.find(({ id }) => id === answers[0])!.statements[0];
  await db.insert(statementDecision).values({ answerId: answers[0], statement: key, verdict: "correct", by });
  await rescore(siteId, register());
  expect(await scores(runId)).toHaveLength(2);
});

it("[W8c] a point zero whose answers nobody read is scored again once somebody reads them", async () => {
  const { siteId, runId, answers } = await measured();
  await db.delete(answerReading);
  await rescore(siteId, register());
  expect(await gateOf(runId)).toContain("facts");
  const [{ id: later }] = await db.insert(run).values({ siteId, kind: "analysis", status: "running", createdAt: new Date(Date.now() + 60_000) }).returning({ id: run.id });
  for (const answerId of answers) await db.insert(answerReading).values({ siteId, answerId, runId: later, model: "example/newer", promptVersion: 2, madeWith: "two", refused: false, treatment: "described", quote: null, recommended: [] });
  const store = await scoreStep([], register()).run("score", { siteId, runId: later, runStepId: later, parameters: {}, signal: new AbortController().signal });
  await db.transaction(async (tx) => void (await store!(tx)));
  expect(await gateOf(runId)).not.toContain("facts");
});

it("[W8c] a point zero nobody had read is counted once from the first reading, and keeps that score", async () => {
  const { siteId, runId } = await measured();
  const count = async (deps: Deps) => db.transaction((await scoring(siteId, runId, deps, randomUUID()))!);
  await rescore(siteId, register());
  const [first] = await scores(runId);
  await db.update(runScore).set({ inputs: { ...first.inputs, isRead: false } }).where(eq(runScore.runId, runId));
  await count(register());
  expect((await scores(runId)).map(({ version, inputs }) => [version, inputs.isRead])).toEqual([[1, false], [2, true]]);
  await db.update(site).set({ businessType: "local_service" }).where(eq(site.id, siteId));
  await count(register());
  expect(await scores(runId)).toHaveLength(2);
});

it("[W8c] a point zero whose slim reading a new name made outdated is counted again once that answer is read in full, and then keeps that score", async () => {
  const { siteId, runId, answers } = await measured();
  await db.update(answerReading).set({ slim: true, madeWith: "slim", treatment: "not_named", recommended: [] }).where(eq(answerReading.answerId, answers[1]));
  await rescore(siteId, register());
  expect(await gateOf(runId)).toContain("facts");
  const reread = async (minutes: number) => {
    const at = new Date(Date.now() + minutes * 60_000);
    const [{ id: later }] = await db.insert(run).values({ siteId, kind: "analysis", status: "done", createdAt: at }).returning({ id: run.id });
    await db.insert(answerReading).values({ siteId, answerId: answers[1], runId: later, model: "example/reader", promptVersion: 1, madeWith: "two", treatment: "described", readAt: at });
    const store = await scoreStep([], register()).run("score", { siteId, runId: later, runStepId: later, parameters: {}, signal: new AbortController().signal });
    await db.transaction(async (tx) => void (await store!(tx)));
  };
  await reread(1);
  expect(await scores(runId)).toHaveLength(2);
  expect(await gateOf(runId)).not.toContain("facts");
  await db.update(site).set({ businessType: "local_service" }).where(eq(site.id, siteId));
  await reread(2);
  expect(await scores(runId)).toHaveLength(2);
});

it("[L.2] [W8c] a new reading of point zero that a person asked for is a new version that names its model; the earlier one stays, and later counts keep to it", async () => {
  const { siteId, runId, answers } = await measured();
  await rescore(siteId, register());
  const [first] = await scores(runId);
  expect(first.inputs).not.toHaveProperty("readWith");
  const read = async (minutes: number, of: string[], parameters = {}) => {
    const at = new Date(Date.now() + minutes * 60_000);
    const [{ id: later }] = await db.insert(run).values({ siteId, kind: "analysis", status: "done", parameters, createdAt: at }).returning({ id: run.id });
    for (const answerId of of) await db.insert(answerReading).values({ siteId, answerId, runId: later, model: "example/newer", promptVersion: 2, madeWith: "two", treatment: "described", readAt: at });
    const store = await scoreStep([], register()).run("score", { siteId, runId: later, runStepId: later, parameters, signal: new AbortController().signal });
    await db.transaction(async (tx) => void (await store!(tx)));
  };
  const readWith = { model: "example/newer", canonical: null, promptVersion: 2 };
  await read(1, answers.slice(1), { zero: readWith });
  expect(await scores(runId)).toEqual([first]);
  // The run that read the last one ended before it was counted: the next, which had nothing to read, counts it.
  const [{ id: lost }] = await db.insert(run).values({ siteId, kind: "analysis", status: "failed", parameters: { zero: readWith } }).returning({ id: run.id });
  await db.insert(answerReading).values({ siteId, answerId: answers[0], runId: lost, model: "example/newer", promptVersion: 2, madeWith: "two", treatment: "described" });
  await read(2, [], { zero: readWith });
  const versions = await scores(runId);
  expect(versions).toMatchObject([{ version: 1 }, { version: 2, inputs: { readWith } }]);
  expect(versions[0]).toEqual(first);

  await read(3, answers);
  expect(await scores(runId)).toEqual(versions);
  await db.update(site).set({ businessType: "local_service" }).where(eq(site.id, siteId));
  await rescore(siteId, register());
  expect((await scores(runId)).at(-1)).toMatchObject({ version: 3, inputs: { readWith, businessType: "local_service" } });
});
