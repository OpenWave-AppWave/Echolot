import { and, asc, eq, inArray } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { answer, answerSource, appSetting, fact, finding, firm, modelCall, page, pageCard, providerCall, providerError, question, questionSet, rawResponse, run, runResult, runStep, site, siteProbe, topic, topicAnswer, websiteTurn } from "@/platform/db/schema";
import { collectOrders } from "@/platform/providers/dataforseo";
import { executeRun } from "@/platform/runs/execute-run";
import type { StepDefinition } from "@/platform/runs/steps";
import { FAKE_LOGIN, startFake } from "@/test/dataforseo/server";
import { FAKE_KEY, MODEL, startFakeModels } from "@/test/openrouter/server";
import { asked, newMember, newSite } from "@/test/sites";
import { siteAt } from "@/test/websites/websites";
import { contentSteps } from "../server";
import { auditSteps } from "../steps";
import { correctCard } from "./correct";
import { pictureOf } from "./picture";
import { contentNow } from "./stage";
import type { Joined } from "./steps";

const data = await startFake();
const models = await startFakeModels();
for (const [name, value] of Object.entries({ DATAFORSEO_TEST_URL: data.url, WEBSITES_TEST_URL: data.url, OPENROUTER_TEST_URL: models.url, OPENROUTER_API_KEY: FAKE_KEY, DATAFORSEO_LOGIN: FAKE_LOGIN.login, DATAFORSEO_PASSWORD: FAKE_LOGIN.password })) vi.stubEnv(name, value);
beforeEach(async () => {
  data.control({ reset: true });
  models.control({ reset: true });
  said = { valid: 1, read: 1, wrong: [] };
  for (const table of [providerError, site, websiteTurn]) await db.delete(table);
  const value = JSON.stringify({ sealed: null, reading: MODEL, writing: null });
  await db.insert(appSetting).values({ name: "openrouter", value }).onConflictDoUpdate({ target: appSetting.name, set: { value } });
});
afterAll(async () => {
  await Promise.all([data.close(), models.close()]);
  await db.$client.end();
});

const HOST = "ogrody.example";
let said: Awaited<ReturnType<Joined["wrongStatements"]>>;
const joined: Joined = { wrongStatements: async () => said, openDisagreements: async () => 0 };
/** A confirmed firm whose assistants cite these addresses. */
async function started({ kind = "trial" as "trial" | "point_zero" | "cycle", cited = ["https://zielen.example/", "https://trzeci.example/"], pages = ["/", "/oferta/projekt", "/oferta/nasadzenia"], text = "Tekst" } = {}) {
  const by = await newMember();
  const { id: siteId } = await newSite(HOST, { brand: "Ogrody Lipa", confirmedAt: new Date(), confirmedBy: by, businessType: "local_service", city: "Kraków", locationCode: 2616, services: ["Projekt ogrodu", "Nasadzenia"] });
  await db.insert(page).values(pages.map((address) => ({ siteId, address, kind: address === "/" ? ("home" as const) : ("offer" as const), studied: true })));
  await db.insert(firm).values(["zielen.example", "trzeci.example"].map((host) => ({ siteId, name: host.split(".")[0], host, reason: "seen" })));
  await db.insert(fact).values({ siteId, type: "price", subject: "Projekt ogrodu", value: "1 500 zł brutto", source: "owner", reference: "rozmowa", sourceDate: "2026-12-01" });
  const [set] = await db.insert(questionSet).values({ siteId, version: 1 }).returning();
  const [{ id: questionId }] = await db.insert(question).values([await asked(siteId, set.id, 1, "Ile kosztuje projekt ogrodu?"), await asked(siteId, set.id, 2, "Czy sadzicie palmy?")]).returning();
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind }).returning();
  const [{ id: answerId }] = await db.insert(answer).values({ siteId, runId, questionId, platform: "chatgpt", origin: "app", repetition: 1, attempt: 1, state: "valid", basis: "searched", text, language: "pl", answeredAt: new Date() }).returning();
  if (cited.length) await db.insert(answerSource).values(cited.map((url, position) => ({ answerId, position, url, host: new URL(url).host, title: null, cited: true })));
  return { siteId, runId };
}
const nothing = (key: string): StepDefinition => ({ key, units: () => ["none"], run: async () => {} });
const steps = [nothing("visit_cited"), nothing("snapshot_firms"), ...auditSteps([]), ...contentSteps([], joined)];
/** The walk through the website waits in the provider's queue, so the run parks and goes on after the collector was there. */
async function go(runId: string) {
  const kinds = Object.fromEntries(["trial", "point_zero", "cycle"].map((kind) => [kind, steps]));
  for (let i = 0; i < 4; i++) {
    await executeRun(runId, kinds, new AbortController().signal, { tries: 2, firstPauseMs: 1 });
    const [{ status, resumeAt }] = await db.select({ status: run.status, resumeAt: run.resumeAt }).from(run).where(eq(run.id, runId));
    if (!resumeAt && status !== "waiting" && status !== "queued") return status;
    await collectOrders();
    await db.update(run).set({ status: "queued", resumeAt: null }).where(eq(run.id, runId));
  }
  throw new Error("the run never ended");
}
const stepsOf = async (runId: string) => Object.fromEntries((await db.select().from(runStep).where(eq(runStep.runId, runId)).orderBy(asc(runStep.position))).map(({ key, status, errorCode }) => [key, errorCode ? `${status} ${errorCode}` : status]));
const found = async (runId: string, code: string) => (await db.select().from(finding).where(and(eq(finding.runId, runId), eq(finding.code, code))))[0];

describe("a run reads the content of a website", () => {
  it("[W6.G] ends done, with a card for every page and one finding for the price that differs", async () => {
    const { siteId, runId } = await started();
    expect(await go(runId)).toBe("done");
    expect(await stepsOf(runId)).toMatchObject({ read_content: "done", propose_cards: "done", find_answers: "done", measure_pages: "done", take_pictures: "done", crawl_site: "done", judge_content: "done" });
    const now = (await contentNow(siteId, joined))!;
    expect(now.content.pages.map(({ address, card }) => [address, card!.card.criteria.length])).toEqual([["/", 12], ["/oferta/nasadzenia", 12], ["/oferta/projekt", 12]]);
    // [R.6] SC-001: both values, and the stored answer behind them.
    const price = await found(runId, "price_in_data");
    expect(price).toMatchObject({ stage: 4, strength: "strong", evidence: "confirmed", rawResponseId: expect.any(String) });
    expect(now.understanding.checks.find(({ code }) => code === "price_in_data")!.details.prices).toEqual([expect.stringMatching(/1800.*\/ 1500/)]);
    expect(await db.$count(finding, and(eq(finding.runId, runId), eq(finding.code, "price_in_data")))).toBe(1);
    // SC-002: the model made one sentence up, and it reaches neither the points nor the screen.
    for (const { card } of now.content.pages) expect(card!.card.criteria.find(({ key }) => key === "names")).toMatchObject({ points: null, good: null, why: "quote_not_found" });
    expect(JSON.stringify(now.content)).not.toContain("Tego zdania nie ma");
  });

  it("[Q.3] [F1.5] measures, takes pictures and walks through the website, each paid once", async () => {
    const { siteId, runId } = await started();
    await go(runId);
    const { content } = (await contentNow(siteId, joined))!;
    expect(content.pages[0].lighthouse).toMatchObject({ times: 1, performance: 82, accessibility: 91, spread: null });
    expect(content.crawl!.facts).toMatchObject({ crawled: 6, brokenLinks: 1, broken: [{ to: `https://${HOST}/nie-ma`, status: 404 }], orphans: [`https://${HOST}/oferta/stara`], titles: [{ title: "O nas", count: 2 }], linksPartly: false });
    expect(content.pictures.map(({ screen, address }) => `${screen} ${address}`)).toEqual(["phone /", "wide /", "phone /oferta/nasadzenia", "wide /oferta/nasadzenia"]);
    const picture = (await pictureOf(siteId, content.pictures[0].id))!;
    expect([picture.type, picture.bytes.subarray(1, 4).toString()]).toEqual(["image/png", "PNG"]);
    expect(await pictureOf((await newSite("other.example")).id, content.pictures[0].id)).toBeNull();
    const paid = await db.select({ endpoint: providerCall.endpoint }).from(providerCall).where(and(eq(providerCall.siteId, siteId), inArray(providerCall.endpoint, ["lighthouse", "page_picture", "site_crawl", "crawl_pages", "crawl_links"])));
    // Three pages of ours and the one competitor that lets us in; the one that does not is not measured.
    expect(Object.fromEntries([...Map.groupBy(paid, ({ endpoint }) => endpoint)].map(([name, all]) => [name, all.length]))).toEqual({ lighthouse: 4, page_picture: 4, site_crawl: 1, crawl_pages: 1, crawl_links: 1 });
    expect(data.sent.length).toBe(new Set(data.sent).size);
  });

  it("[W6.4] reads one cited page of a competitor and leaves alone the one whose robots.txt says so", async () => {
    const { siteId, runId } = await started();
    await go(runId);
    const { content } = (await contentNow(siteId, joined))!;
    expect(content.firms.map(({ url, problem, reading, card }) => [url, problem, !!reading, !!card])).toEqual([["https://trzeci.example/", "robots_refused", false, false], ["https://zielen.example/", null, true, true]]);
    // [X.1] Its sentences reach neither the register nor the question about our pages.
    const theirs = "14 dni od wizyty";
    expect((await db.select({ value: fact.value }).from(fact).where(eq(fact.siteId, siteId))).map(({ value }) => value)).toEqual(["1 500 zł brutto"]);
    const topics = models.asked.filter(({ response_format }) => response_format.json_schema.name === "find_answers");
    expect(topics.length).toBeGreaterThan(0);
    expect(JSON.stringify(topics)).not.toContain(theirs);
    expect(JSON.stringify(models.asked)).toContain(theirs);
  });

  it("[T.2] answers the questions of the bank from the pages, with the sentence", async () => {
    const { siteId, runId } = await started();
    await go(runId);
    const { content } = (await contentNow(siteId, joined))!;
    expect(content.topics.map(({ question: text, state, page: at, quote }) => [text, state, at, quote])).toEqual([
      ["Ile kosztuje projekt ogrodu?", "yes", "/oferta/projekt", "Projekt ogrodu kosztuje 1 500 zł brutto."],
      ["Czy sadzicie palmy?", "no", null, null],
    ]);
    expect(await found(runId, "questions_unanswered")).toMatchObject({ receiver: "input" });
  });

  it("[U.3] reads the pages for working questions alone, and shows no question set aside", async () => {
    const { siteId, runId } = await started();
    const added = { siteId, subject: "other" as const, source: "phrase" as const, sourceText: "x", createdAt: new Date(Date.now() - 60_000) };
    await db.insert(topic).values([{ ...added, key: "off", question: "Jaka będzie pogoda?", scope: "off_topic" as const }, { ...added, key: "new", question: "Czy kopiecie studnie?" }]);
    await go(runId);
    const sent = JSON.stringify(models.asked.filter(({ response_format }) => response_format.json_schema.name === "find_answers"));
    expect(sent).toContain("Czy sadzicie palmy?");
    expect(sent).not.toMatch(/pogoda|studnie/);
    // One not sorted yet was not asked about, so it has no state; past results keep it until it is sorted.
    const { content } = (await contentNow(siteId, joined))!;
    expect(content.topics.map(({ question: text, state }) => [text, state])).toEqual([["Czy kopiecie studnie?", null], ["Ile kosztuje projekt ogrodu?", "yes"], ["Czy sadzicie palmy?", "no"]]);
  });

  it("[U.7] asks about 30 questions at once, after the pages, which stand first and are the same each time", async () => {
    const { siteId, runId } = await started();
    const added = { siteId, subject: "other" as const, source: "phrase" as const, sourceText: "x", scope: "service" as const, createdAt: new Date(Date.now() - 60_000) };
    // Two questions of the set are in the bank already.
    await db.insert(topic).values(Array.from({ length: 33 }, (_, i) => ({ ...added, key: `k${i}`, question: `Czy robicie rzecz numer ${i}?` })));
    await go(runId);
    const sent = models.asked.filter(({ response_format }) => response_format.json_schema.name === "find_answers").map(({ messages }) => messages[1].content as unknown as { text: string; cache_control?: object }[]);
    expect(sent.map(([, { text }]) => text.match(/"number"/g)!.length).sort()).toEqual([30, 5]);
    expect(sent[0][0]).toEqual(sent[1][0]);
    expect(sent[0][0]).toMatchObject({ text: expect.stringContaining('"pages"'), cache_control: { type: "ephemeral" } });
    expect(await db.$count(topicAnswer, eq(topicAnswer.runId, runId))).toBe(35);
  });

  it("goes on with the questions of a run begun by the version before, whose units had numbers", async () => {
    const { siteId, runId } = await started();
    const steps = await db.select().from(topic).where(eq(topic.siteId, siteId)).orderBy(asc(topic.createdAt), asc(topic.id));
    const [step] = await db.insert(runStep).values({ runId, position: 99, key: "find_answers", provider: "openrouter", done: 1, total: 2 }).returning();
    await db.insert(runResult).values({ runStepId: step.id, unit: "topics 1" });
    await db.insert(topicAnswer).values({ runId, topicId: steps[0].id, state: "no", missing: "x", model: "example/reader-small", promptVersion: 1 });
    await go(runId);
    const sent = JSON.stringify(models.asked.filter(({ response_format }) => response_format.json_schema.name === "find_answers"));
    expect(sent).toContain(steps[1].question);
    expect(sent).not.toContain(steps[0].question);
    expect((await db.select().from(runStep).where(eq(runStep.id, step.id)))[0]).toMatchObject({ status: "done", done: 2, total: 2 });
  });

  it("[U.3] does not count a run again over a question brought back after it began", async () => {
    const { siteId, runId } = await started();
    await db.insert(topic).values({ siteId, key: "off", question: "Jaka będzie pogoda?", subject: "other", source: "phrase", sourceText: "x", scope: "off_topic", createdAt: new Date(Date.now() - 60_000) });
    await go(runId);
    const before = (await contentNow(siteId, joined))!;
    await db.update(topic).set({ scope: "kept", backAt: new Date() }).where(eq(topic.key, "off"));
    const after = (await contentNow(siteId, joined))!;
    expect(after.content.topics).toEqual(before.content.topics);
    expect(after.content.pages.map(({ card }) => card?.card)).toEqual(before.content.pages.map(({ card }) => card?.card));
    expect(after.understanding.checks).toEqual(before.understanding.checks);
  });

  it("[X.3] finds the wrong amount of an answer on the own page", async () => {
    said = { valid: 1, read: 1, wrong: [{ type: "price", quote: "Projekt kosztuje 1 500 zł.", value: "1 500 zł", subject: "Projekt ogrodu", known: "1 700 zł", answers: 1 }] };
    const { runId } = await started();
    await go(runId);
    expect(await found(runId, "answer_from_page")).toMatchObject({ evidence: "confirmed", strength: "strong" });
  });

  it("counts a link written in the words of an answer as a citation of ours and of a competitor", async () => {
    const { siteId, runId } = await started({ cited: [], text: `Zobacz https://${HOST}/oferta/projekt oraz https://zielen.example/.` });
    await go(runId);
    const { content, citation } = (await contentNow(siteId, joined))!;
    expect(citation.checks.find(({ code }) => code === "own_cited")).toMatchObject({ state: "good", details: { cited: 1 } });
    expect(content.firms.map(({ url }) => url)).toEqual(["https://zielen.example/"]);
  });

  it.each(["point_zero", "cycle"] as const)("[W2.4] takes the middle of five measurements in every whole measurement: %s", async (kind) => {
    const { siteId, runId } = await started({ kind, pages: ["/"], cited: [] });
    await go(runId);
    const [home] = (await contentNow(siteId, joined))!.content.pages;
    expect(home.lighthouse).toMatchObject({ times: 5, performance: 82, spread: [82, 82] });
    expect((await contentNow(siteId, joined))!.content.firms).toEqual([]);
  });
});

describe("what goes wrong stays small", () => {
  it("a model that fails leaves the pages without its points and the run partial", async () => {
    models.control({ always: { content: { nonsense: true } } });
    const { siteId, runId } = await started();
    expect(await go(runId)).toBe("partial");
    const { content, understanding } = (await contentNow(siteId, joined))!;
    expect(content.pages.every(({ card }) => card!.read === null && card!.problem !== null && card!.card.judged < 12)).toBe(true);
    expect(await db.$count(topicAnswer, eq(topicAnswer.runId, runId))).toBe(0);
    expect(understanding.verdict).not.toBe("works");
    // What code found holds without the model.
    expect(await found(runId, "price_in_data")).toBeTruthy();
  });

  it("[F7.5] a measurement that the provider refuses is no data, and the rest is judged", async () => {
    data.control({ of: "lighthouse", code: { status: 50000, at: "task" } });
    const { siteId, runId } = await started();
    expect(await go(runId)).toBe("partial");
    const { content, citation } = (await contentNow(siteId, joined))!;
    expect(content.pages.every(({ lighthouse }) => lighthouse === null)).toBe(true);
    expect(citation.checks.find(({ code }) => code === "speed")!.state).toBe("unknown");
    expect((await stepsOf(runId)).judge_content).toBe("done");
  });

  it("a walk that robots.txt forbids makes no verdict", async () => {
    data.control({ of: "summary", result: { domain_info: { extended_crawl_status: "forbidden_robots" } } });
    const { siteId, runId } = await started();
    await go(runId);
    const { content, understanding } = (await contentNow(siteId, joined))!;
    expect(content.crawl!.facts.status).toBe("forbidden_robots");
    for (const code of ["broken_links", "orphan_pages", "titles_repeated"]) expect(understanding.checks.find((one) => one.code === code)!.state).toBe("unknown");
    expect(await db.$count(providerCall, and(eq(providerCall.siteId, siteId), eq(providerCall.endpoint, "crawl_pages")))).toBe(0);
  });

  it("reads nothing twice after the worker went away in the middle", async () => {
    const { runId } = await started();
    const control = new AbortController();
    const cut = steps.map((step) => (step.key === "propose_cards" ? { ...step, run: async (unit: string, context: Parameters<StepDefinition["run"]>[1]) => { control.abort(); return step.run(unit, context); } } : step));
    await executeRun(runId, { trial: cut }, control.signal, { tries: 1, firstPauseMs: 1 }).catch(() => {});
    await db.update(run).set({ status: "queued", resumeAt: null }).where(eq(run.id, runId));
    expect(await go(runId)).toBe("done");
    expect(await db.$count(pageCard, eq(pageCard.runId, runId))).toBe(4);
    expect(await db.$count(modelCall, eq(modelCall.state, "done"))).toBeGreaterThanOrEqual(5);
  });
});

it("[W8c] what is read of one run stays when another run follows and the website says something in two ways", async () => {
  const { siteId, runId } = await started({ kind: "point_zero" });
  await go(runId);
  const report = async () => {
    const { content, run: own, understanding, citation } = (await contentNow(siteId, { ...joined, openDisagreements: async () => 7 }, runId))!;
    return { content, own, understanding, citation };
  };
  const before = await report();
  expect(before).toMatchObject({ own: { id: runId }, content: { answers: { disagreements: 0 } } });
  const [{ id: nextId }] = await db.insert(run).values({ siteId, kind: "trial" }).returning();
  await go(nextId);
  expect((await contentNow(siteId, joined))!.run.id).toBe(nextId);
  expect(await report()).toEqual(before);
  expect(await contentNow((await newSite("other.example")).id, joined, runId)).toBeNull();
});

describe("the word of a person", () => {
  it("[W6.1] changes the points, stays for the same sentences in the next run, and can be taken back", async () => {
    const { siteId, runId } = await started();
    await go(runId);
    const by = await newMember();
    const pageNow = async () => (await contentNow(siteId, joined))!.content.pages.find(({ address }) => address === "/oferta/projekt")!.card!;
    const before = await pageNow();
    expect(await correctCard(siteId, by, { cardId: before.id, criterion: "differentiator", points: 2 })).toBe(true);
    expect((await pageNow()).card.points).toBe(before.card.points + 2);
    expect(await correctCard((await newSite("other.example")).id, by, { cardId: before.id, criterion: "person", points: 0 })).toBe(false);

    const [{ id: nextId }] = await db.insert(run).values({ siteId, kind: "trial" }).returning();
    await go(nextId);
    expect((await pageNow()).card.criteria.find(({ key }) => key === "differentiator")).toMatchObject({ points: 2, corrected: true });
    expect(await correctCard(siteId, by, { cardId: (await pageNow()).id, criterion: "differentiator", points: null })).toBe(true);
    expect((await pageNow()).card.points).toBe(before.card.points);
  });
});

it("everything goes with the site", async () => {
  const { siteId, runId } = await started();
  await go(runId);
  await db.delete(site).where(eq(site.id, siteId));
  for (const table of [pageCard, siteProbe, rawResponse]) expect(await db.$count(table, eq(table.siteId, siteId))).toBe(0);
  expect(await db.$count(topicAnswer, eq(topicAnswer.runId, runId))).toBe(0);
  expect(siteAt(HOST)).toBeTruthy();
});
