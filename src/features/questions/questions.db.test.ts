import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { appSetting, firm, phrase, providerError, question, questionSet, run, runStep, site, topic } from "@/platform/db/schema";
import { executeRun } from "@/platform/runs/execute-run";
import { siteFlows } from "@/platform/runs/flow-data";
import { FAKE_LOGIN, startFake } from "@/test/dataforseo/server";
import { FAKE_KEY, MODEL, startFakeModels } from "@/test/openrouter/server";
import { newMember, newSite } from "@/test/sites";
import { questionKey } from "@/lib/phrases";
import { brokenRules } from "./rules";
import { addCustomerQuestions, approveSet, DRAFT_INPUT, type DraftInput, dropDraft, saveDraft, setsOf, setSubject, startVersion, topicsOf } from "./sets";
import { firmNow } from "./firm";
import { QUESTION_STEPS } from "./steps";
import { linkPhrase } from "./topics";

const data = await startFake();
const model = await startFakeModels();
vi.stubEnv("DATAFORSEO_TEST_URL", data.url);
vi.stubEnv("OPENROUTER_TEST_URL", model.url);
vi.stubEnv("DATAFORSEO_LOGIN", FAKE_LOGIN.login);
vi.stubEnv("DATAFORSEO_PASSWORD", FAKE_LOGIN.password);
vi.stubEnv("OPENROUTER_API_KEY", FAKE_KEY);
const chooseModel = async (reading: unknown) => {
  const value = JSON.stringify({ sealed: null, reading, writing: null });
  await db.insert(appSetting).values({ name: "openrouter", value }).onConflictDoUpdate({ target: appSetting.name, set: { value } });
};
beforeEach(async () => {
  data.control({ reset: true });
  model.control({ reset: true });
  await db.delete(providerError);
  await db.delete(site);
  await chooseModel(MODEL);
});
afterAll(async () => {
  await Promise.all([data.close(), model.close()]);
  await db.$client.end();
});

const PROFILE = { brand: "Serwis Kowalski", brandVariants: ["Kowalski"], confirmedAt: new Date(), businessType: "local_service" as const, city: "Kraków", locationCode: 1011435, services: ["naprawa ekspresu", "przegląd ekspresu"] };
async function confirmed(values: Partial<typeof site.$inferInsert> = {}, rival = true) {
  const memberId = await newMember();
  const { id: siteId } = await newSite(`${memberId}.example`, { ...PROFILE, confirmedBy: memberId, ...values });
  if (rival) await db.insert(firm).values({ siteId, name: "Rywal", host: "rywal.example", reason: "seen" });
  return { siteId, memberId };
}
async function collect(siteId: string, readingLimit?: string) {
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "questions", readingLimit }).returning();
  await executeRun(runId, { questions: QUESTION_STEPS }, new AbortController().signal, { tries: 2, firstPauseMs: 1 });
  return Object.fromEntries((await db.select().from(runStep).where(eq(runStep.runId, runId))).map(({ key, status, errorCode }) => [key, errorCode ? `${status} ${errorCode}` : status]));
}
const DONE = { read_suggestions: "done", read_demand: "done", read_questions: "done", sort_questions: "done", propose_set: "done" };
const phrases = (siteId: string) => db.select().from(phrase).where(eq(phrase.siteId, siteId));
const draftInput = (draft: NonNullable<Awaited<ReturnType<typeof setsOf>>["draft"]>): DraftInput => ({
  setId: draft.id, seen: draft.editedAt?.toISOString() ?? null,
  questions: draft.questions.map(({ id, text, basket, service }) => ({ questionId: id, topicId: null, text, basket, service })),
});
const save = (siteId: string, memberId: string, input: DraftInput) => saveDraft(siteId, memberId, DRAFT_INPUT.parse(input));

describe("collecting questions", () => {
  it("[W3.6] [W3.7] ends with a set that keeps every rule, each question with its source, and keeps out what no source allows", async () => {
    const { siteId } = await confirmed();
    expect(await collect(siteId)).toEqual(DONE);
    const { draft, approved } = await setsOf(siteId);
    expect(approved).toBeNull();
    expect(draft).toMatchObject({ version: 1, wordedBy: "model", editedAt: null });
    expect(brokenRules(draft!.questions, (await firmNow(siteId))!)).toEqual([]);
    expect(draft!.questions.map(({ position }) => position)).toEqual(Array.from({ length: 18 }, (_, i) => i + 1));
    expect(draft!.questions.every(({ topicId, sourceText }) => topicId && sourceText)).toBe(true);
    const texts = draft!.questions.map(({ text }) => text);
    expect(texts.join("\n")).not.toMatch(/777|Skąd wzięło|to dobry wybór/);
    expect(texts).toContain("Potrzebuję kogoś, kto zrobi to dobrze: naprawa ekspresu (Kraków). Kogo polecasz i ile to kosztuje?");
    const asked = draft!.questions.find(({ source }) => source === "people_also_ask")!;
    expect(asked).toMatchObject({ text: "Zastanawiam się: Ile kosztuje naprawa ekspresu?", sourceText: "Ile kosztuje naprawa ekspresu?", basket: "informational" });
  });

  it("[W3.1] [W3.2] [F2.1] [X.7] reads demand for the country, and keeps it with the question made of the phrase", async () => {
    const { siteId } = await confirmed();
    await collect(siteId);
    const rows = await phrases(siteId);
    const of = (text: string) => rows.find((one) => one.text === text)!;
    expect(of("naprawa ekspresu")).toMatchObject({ country: "PL", language: "pl", cpc: 3.2, difficulty: 21, intent: "commercial", service: "naprawa ekspresu" });
    expect(of("naprawa ekspresu").months).toHaveLength(12);
    // Asked, and the provider has nothing: no data, not a zero.
    expect(of("ile kosztuje naprawa ekspresu do kawy")).toMatchObject({ months: [], cpc: null });
    expect(of("odkamienianie ekspresu").intent).toBe("informational");
    const { draft } = await setsOf(siteId);
    const buying = draft!.questions.find(({ basket, source }) => basket === "buying" && source === "phrase")!;
    expect(buying.demand).toMatchObject({ phrase: buying.sourceText, median: 90, odd: [], country: "PL" });
    expect(data.log.filter(({ path }) => path.includes("keyword_overview") || path.includes("keyword_ideas"))).toHaveLength(2);
  });

  it("[W3.3] [W3.4] [W3.5] asks people's questions in the city on a phone, the trend of the main phrases, and AI volume only where there is some", async () => {
    const { siteId } = await confirmed();
    await collect(siteId);
    const serps = data.tasks.filter(({ endpoint }) => endpoint === "serp/google/organic");
    expect(serps.length).toBeGreaterThanOrEqual(5);
    expect(serps.length).toBeLessThanOrEqual(10);
    expect(serps.every(({ data: { location_code, device, people_also_ask_click_depth } }) => location_code === 1011435 && device === "mobile" && people_also_ask_click_depth === 2)).toBe(true);
    const rows = await phrases(siteId);
    expect(rows.filter(({ trend }) => trend).length).toBeGreaterThanOrEqual(3);
    expect(rows.find(({ text }) => text === "naprawa ekspresu")).toMatchObject({ aiVolume: 40, aiVolumeState: "known" });
    expect(rows.find(({ text }) => text === "ile kosztuje naprawa ekspresu do kawy")).toMatchObject({ aiVolume: null, aiVolumeState: "no_data" });

    const { siteId: german } = await confirmed({ country: "PL", language: "de" });
    await collect(german);
    expect(new Set((await phrases(german)).map(({ aiVolumeState }) => aiVolumeState))).toEqual(new Set(["not_supported"]));
    expect(data.tasks.filter(({ endpoint, data: sent }) => endpoint.includes("ai_keyword_data/keywords") && sent.language_code === "de")).toEqual([]);
  });

  it("[D.2] one question is one topic, and phrases counted together hang on it", async () => {
    const { siteId } = await confirmed();
    await collect(siteId);
    const topics = await topicsOf(siteId);
    expect(new Set(topics.map(({ key }) => key)).size).toBe(topics.length);
    expect(topics.filter(({ question: text }) => /^Ile kosztuje naprawa ekspresu\?$/i.test(text))).toHaveLength(1);
    const linked = (await phrases(siteId)).filter(({ text }) => text === "ile kosztuje naprawa ekspresu do kawy");
    expect(linked[0].topicId).toBe(topics.find(({ question: text }) => text === linked[0].text)!.id);
    await collect(siteId);
    expect(await topicsOf(siteId)).toHaveLength(topics.length);
  });

  it("a market without any data still ends with a set, made of patterns when no model is connected", async () => {
    await chooseModel(null);
    data.control({ result: { items: [], items_count: 0, item_types: [] } });
    const { siteId } = await confirmed();
    const steps = await collect(siteId);
    expect(steps.propose_set).toBe("done");
    const { draft } = await setsOf(siteId);
    expect(draft!.wordedBy).toBe("patterns");
    expect(brokenRules(draft!.questions, (await firmNow(siteId))!)).toEqual([]);
    expect(new Set(draft!.questions.map(({ source }) => source))).toEqual(new Set(["profile"]));
    expect(draft!.questions.every(({ demand }) => demand === null)).toBe(true);
  });

  it("[U.5] at the limit of the run neither the sorting nor the set goes on without the model: both wait for a higher one", async () => {
    const { siteId } = await confirmed();
    await db.insert(topic).values({ siteId, key: "k", question: "Jaka będzie pogoda?", subject: "other", source: "people_also_ask", sourceText: "Jaka będzie pogoda?" });
    expect(await collect(siteId, "0.01")).toEqual({ ...DONE, sort_questions: "waiting reading_limit", propose_set: "queued" });
    // Sorted by hand, so that the set gets its turn.
    await db.update(topic).set({ scope: "service" }).where(eq(topic.siteId, siteId));
    const [{ id: runId }] = await db.update(run).set({ status: "queued" }).where(eq(run.siteId, siteId)).returning();
    await db.update(runStep).set({ status: "done", errorCode: null }).where(and(eq(runStep.runId, runId), eq(runStep.key, "sort_questions")));
    await executeRun(runId, { questions: QUESTION_STEPS }, new AbortController().signal, { tries: 2, firstPauseMs: 1 });
    expect(await db.select({ status: runStep.status, code: runStep.errorCode }).from(runStep).where(and(eq(runStep.runId, runId), eq(runStep.key, "propose_set")))).toEqual([{ status: "waiting", code: "reading_limit" }]);
    expect((await setsOf(siteId)).draft).toBeNull();
    expect(model.asked).toEqual([]);
  });

  it("[W3.7] gives as a source only what people search for, and says nothing of a demand it did not get", async () => {
    data.control({ of: "keyword_overview", code: { status: 40501, at: "task" } });
    const { siteId } = await confirmed();
    expect((await collect(siteId)).read_demand).toMatch(/^failed/);
    const rows = await phrases(siteId);
    expect(rows.filter(({ origin }) => origin === "suggested").every(({ readAt, months }) => readAt === null && months.length === 0)).toBe(true);
    const { draft } = await setsOf(siteId);
    const made = new Set(rows.filter(({ origin }) => origin === "made").map(({ text }) => text));
    expect(draft!.questions.filter(({ source, sourceText }) => source === "phrase" && made.has(sourceText))).toEqual([]);
  });

  it("[D.1] [D.3] follows a corrected profile, and pays for a phrase once", async () => {
    const { siteId } = await confirmed({ services: ["naprawa ekspresu", "montaż okien"] });
    await collect(siteId);
    const paid = () => data.log.filter(({ path }) => path.includes("keyword_overview")).length;
    expect(paid()).toBe(1);
    await collect(siteId);
    expect(paid()).toBe(1);
    await db.update(site).set({ services: ["naprawa ekspresu"] }).where(eq(site.id, siteId));
    await collect(siteId);
    const { draft } = await setsOf(siteId);
    expect(draft!.questions.map(({ text, sourceText }) => `${text} ${sourceText}`).join("\n")).not.toMatch(/okien/);
  });

  it("[D.2] phrases with one core belong to the question made of any of them, and a phrase that has its question keeps it", async () => {
    const { siteId } = await confirmed();
    await collect(siteId);
    const [mine, other] = await topicsOf(siteId);
    const add = (text: string, coreKeyword: string | null, topicId: string | null = null) => ({ siteId, country: "PL", language: "pl", origin: "idea" as const, text, coreKeyword, topicId });
    await db.insert(phrase).values([add("serwis młynka cena", "serwis młynka"), add("serwis młynka cennik", "serwis młynka"), add("serwis młynka", null), add("młynek serwis", "serwis młynka", other.id), add("młynek nowy", null)]);
    await db.transaction((tx) => linkPhrase(tx, siteId, "serwis młynka cena", mine.id));
    const at = new Map((await phrases(siteId)).map(({ text, topicId }) => [text, topicId]));
    expect(["serwis młynka cena", "serwis młynka cennik", "serwis młynka", "młynek serwis", "młynek nowy"].map((text) => at.get(text))).toEqual([mine.id, mine.id, mine.id, other.id, null]);
  });

  it("asks nobody to compare the firm with another one of the same name", async () => {
    const { siteId } = await confirmed();
    await db.insert(firm).values({ siteId, name: "Kowalski Serwis", host: "inny.example", reason: "seen" });
    expect((await firmNow(siteId))!.competitors).toEqual(["Rywal"]);
  });
  it("does not start without services", async () => {
    const { siteId } = await confirmed({ services: [] });
    expect(await collect(siteId)).toMatchObject({ read_suggestions: "failed no_services", propose_set: "failed no_services" });
    expect((await setsOf(siteId)).draft).toBeNull();
  });
});

describe("the set and a person", () => {
  it("[W3.7] is approved once, by one of two members, and then nothing changes it; version 2 starts from it", async () => {
    const { siteId, memberId } = await confirmed();
    await collect(siteId);
    const { draft } = await setsOf(siteId);
    const results = await Promise.all([approveSet(siteId, memberId, draft!.id, null), approveSet(siteId, memberId, draft!.id, null)]);
    expect(results.filter(({ ok }) => ok)).toHaveLength(1);
    expect(results.find(({ ok }) => !ok)).toEqual({ ok: false, error: "set_changed" });
    expect(await save(siteId, memberId, draftInput(draft!))).toEqual({ ok: false, error: "set_changed" });

    expect(await startVersion(siteId)).toEqual({ ok: true });
    expect(await startVersion(siteId)).toEqual({ ok: false, error: "set_changed" });
    const second = (await setsOf(siteId)).draft!;
    expect(second).toMatchObject({ version: 2 });
    expect(second.questions.map(({ text }) => text)).toEqual(draft!.questions.map(({ text }) => text));
    // A person started it, so a run leaves it alone.
    await collect(siteId);
    expect((await setsOf(siteId)).draft!.id).toBe(second.id);
    expect(await dropDraft(siteId, second.id, second.editedAt!.toISOString())).toEqual({ ok: true });
    expect((await setsOf(siteId)).approved!.questions).toHaveLength(18);
  });

  it("[T.1] is edited: a question from the bank keeps its source, a typed one is the team's, and an older screen writes nothing over", async () => {
    const { siteId, memberId } = await confirmed();
    await collect(siteId);
    expect(await addCustomerQuestions(siteId, memberId, "Czy dojeżdżacie do Wieliczki?\nczy dojeżdżacie do wieliczki\nNapisz: jan@example.com\nIle kosztuje naprawa ekspresu?")).toEqual({ ok: true, added: 1, known: 1, refused: [{ line: 3, why: "personal" }] });
    const pasted = (await topicsOf(siteId)).filter(({ source }) => source === "customer");
    // One of them was known from Google: that a customer asked it is worth more.
    expect(pasted.map(({ question: text }) => questionKey(text)).sort()).toEqual([questionKey("Czy dojeżdżacie do Wieliczki?"), questionKey("Ile kosztuje naprawa ekspresu?")].sort());
    const customer = pasted.find(({ question: text }) => /Wieliczki/i.test(text))!;
    expect(customer).toMatchObject({ addedBy: memberId });
    const { draft } = await setsOf(siteId);
    const input = draftInput(draft!);
    const last = input.questions.length - 1;
    const one = input.questions[last];
    input.questions[last] = { ...one, questionId: null, topicId: customer.id, text: customer.question };
    input.questions[last - 1] = { ...one, questionId: null, topicId: null, text: "Jak często robić przegląd ekspresu w biurze?" };
    const saved = await save(siteId, memberId, input);
    expect(saved).toMatchObject({ ok: true });
    const now = (await setsOf(siteId)).draft!;
    expect(now.questions.slice(-2)).toMatchObject([{ source: "team", sourceText: "Jak często robić przegląd ekspresu w biurze?" }, { source: "customer", topicId: customer.id }]);
    expect(now.questions[0]).toMatchObject({ source: draft!.questions[0].source, sourceText: draft!.questions[0].sourceText });
    expect(await save(siteId, memberId, input)).toEqual({ ok: false, error: "set_changed" });
    await collect(siteId);
    expect((await setsOf(siteId)).draft!.questions.map(({ text }) => text)).toEqual(now.questions.map(({ text }) => text));
  });

  it("is saved again and again, keeps the demand of a phrase from the bank, and drops a source the words left", async () => {
    const { siteId, memberId } = await confirmed();
    await collect(siteId);
    const known = (await phrases(siteId)).find(({ text }) => text === "ile kosztuje naprawa ekspresu")!;
    const [fromPhrase] = await db.insert(topic).values({ siteId, key: "own", question: known.text, subject: "price", source: "phrase", sourceText: known.text, service: known.service, scope: "service" }).returning();
    const first = draftInput((await setsOf(siteId)).draft!);
    first.questions[first.questions.length - 1] = { questionId: null, topicId: fromPhrase.id, text: fromPhrase.question, basket: "informational", service: null };
    expect(await save(siteId, memberId, first)).toMatchObject({ ok: true });
    const second = draftInput((await setsOf(siteId)).draft!);
    const at = (await setsOf(siteId)).draft!.questions.findIndex(({ source, basket }) => source === "phrase" && basket === "buying");
    second.questions[at] = { ...second.questions[at], text: "Kto wynajmuje sprzęt do biura w okolicy?" };
    expect(await save(siteId, memberId, second)).toMatchObject({ ok: true });
    const now = (await setsOf(siteId)).draft!.questions;
    expect(now.at(-1)).toMatchObject({ source: "phrase", demand: { phrase: known.text, median: 90, months: 12, country: "PL" } });
    expect(now[at]).toMatchObject({ source: "team", demand: null });
    const third = draftInput((await setsOf(siteId)).draft!);
    third.questions[0] = { ...third.questions[0], text: `${third.questions[0].text} 600 700 800` };
    expect(await save(siteId, memberId, third)).toEqual({ ok: false, error: "set_breaks_rules" });
  });
  it("takes only so much text at once", async () => {
    const { siteId, memberId } = await confirmed();
    expect(await addCustomerQuestions(siteId, memberId, Array.from({ length: 501 }, (_, i) => `Pytanie numer ${i}?`).join("\n"))).toEqual({ ok: false, error: "paste_too_long" });
    await db.insert(topic).values(Array.from({ length: 3000 }, (_, i) => ({ siteId, key: `k${i}`, question: `Pytanie ${i}?`, subject: "other" as const, source: "autocomplete" as const, sourceText: "x" })));
    expect(await addCustomerQuestions(siteId, memberId, "Jeszcze jedno?")).toEqual({ ok: false, error: "bank_full" });
  });

  it("leads the site on to the audit, and only that site", async () => {
    const [mine, other] = [await confirmed(), await confirmed()];
    const approved = async () => Object.fromEntries((await siteFlows()).map(({ site: one }) => [one.id, one.questionsApproved]));
    for (const { siteId } of [mine, other]) await collect(siteId);
    expect(await approved()).toEqual({ [mine.siteId]: false, [other.siteId]: false });
    const { draft } = await setsOf(mine.siteId);
    expect(await approveSet(mine.siteId, mine.memberId, draft!.id, null)).toEqual({ ok: true });
    expect(await approved()).toEqual({ [mine.siteId]: true, [other.siteId]: false });
    await db.delete(site).where(eq(site.id, mine.siteId));
    expect(await approved()).toEqual({ [other.siteId]: false });
  });
  it("is not approved while it breaks a rule that would spoil the measurement", async () => {
    const { siteId, memberId } = await confirmed();
    await collect(siteId);
    const { draft } = await setsOf(siteId);
    const input = draftInput(draft!);
    input.questions = input.questions.slice(0, 14);
    const saved = await save(siteId, memberId, input);
    expect(await approveSet(siteId, memberId, draft!.id, saved.ok ? saved.seen : null)).toEqual({ ok: false, error: "set_breaks_rules" });
    expect(await db.$count(questionSet, and(eq(questionSet.siteId, siteId), isNull(questionSet.approvedAt)))).toBe(1);
  });

  it("nothing of another site gets into a set, and a corrected subject stays", async () => {
    const [mine, other] = [await confirmed(), await confirmed()];
    await collect(mine.siteId);
    await collect(other.siteId);
    const { draft } = await setsOf(mine.siteId);
    const foreign = (await setsOf(other.siteId)).draft!;
    const foreignTopic = (await topicsOf(other.siteId))[0];
    const input = draftInput(draft!);
    for (const row of [{ questionId: foreign.questions[0].id, topicId: null }, { questionId: null, topicId: foreignTopic.id }]) expect(await save(mine.siteId, mine.memberId, { ...input, questions: [{ ...input.questions[0], ...row }] })).toEqual({ ok: false, error: "set_changed" });
    expect(await save(mine.siteId, mine.memberId, { ...input, setId: foreign.id })).toEqual({ ok: false, error: "set_changed" });
    expect(await setSubject(mine.siteId, mine.memberId, foreignTopic.id, "price")).toEqual({ ok: false, error: "topic_gone" });

    const [people] = await db.select().from(topic).where(and(eq(topic.siteId, mine.siteId), eq(topic.source, "people_also_ask"))).limit(1);
    expect(people.subject).toBe("problems");
    await setSubject(mine.siteId, mine.memberId, people.id, "lists");
    await collect(mine.siteId);
    expect((await db.select().from(topic).where(eq(topic.id, people.id)))[0].subject).toBe("lists");
    expect(await db.$count(question, eq(question.questionSetId, foreign.id))).toBe(18);
  });
});
