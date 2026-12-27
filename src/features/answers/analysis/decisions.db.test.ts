import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, it } from "vitest";
import type { Treatment, Verdict } from "@/platform/db/answer-kinds";
import { db } from "@/platform/db/client";
import { answer, answerReading, answerSource, answerStatement, fact, firm, mentionData, page, pageReading, question, questionSet, run, site, siteProbe, sourceDomain, statementDecision } from "@/platform/db/schema";
import { asked, newMember, newSite } from "@/test/sites";
import { addLookalike, decide, dropLookalike, rule, typeDomain } from "./decisions";
import { lastAnswered } from "./versions";
import { analysisOf, cellOf } from "./page";

beforeEach(async () => {
  await db.delete(site);
  await db.delete(sourceDomain);
});
afterAll(() => db.$client.end());

type Said = { quote: string; value: string; verdict: Verdict | null; priceOf?: "firm" | "market" };
type Given = { basket?: "brand" | "buying"; repetition?: number; text: string; treatment?: Treatment; recommended?: string[]; said?: Said[]; hosts?: string[]; unread?: true };
/** Point zero of a site whose answers were read already. */
async function read(host: string, given: Given[]) {
  const by = await newMember();
  const { id: siteId } = await newSite(host, { brand: "Serwis Kowalski", city: "Kraków", services: ["Naprawa ekspresu"], confirmedAt: new Date(), confirmedBy: by });
  const [set] = await db.insert(questionSet).values({ siteId, version: 1 }).returning();
  const ids = { brand: "", buying: "" };
  for (const [i, basket] of (["brand", "buying"] as const).entries()) ids[basket] = (await db.insert(question).values({ ...(await asked(siteId, set.id, i + 1, `Pytanie numer ${i + 1}?`)), basket }).returning())[0].id;
  await db.update(questionSet).set({ approvedAt: new Date(), approvedBy: by }).where(eq(questionSet.id, set.id));
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "point_zero", status: "done", questionSetId: set.id }).returning();
  const answers: string[] = [];
  for (const { basket = "buying", repetition = 1, text, treatment = "described", recommended = [], said = [], hosts = [], unread } of given) {
    const [{ id }] = await db.insert(answer).values({ siteId, runId, questionId: ids[basket], platform: "chatgpt", origin: "app", repetition, attempt: 1, state: "valid", basis: "searched", text, language: "pl", answeredAt: new Date() }).returning();
    if (hosts.length) await db.insert(answerSource).values(hosts.map((one, i) => ({ answerId: id, position: i + 1, url: `https://${one}/strona`, host: one, title: null, cited: true })));
    answers.push(id);
    if (unread) continue;
    const [{ id: readingId }] = await db.insert(answerReading).values({ siteId, answerId: id, runId, model: "example/reader", promptVersion: 1, madeWith: "one", refused: false, treatment, quote: null, recommended: recommended.map((name) => ({ name, quote: name })) }).returning();
    if (said.length) await db.insert(answerStatement).values(said.map(({ priceOf = "firm", ...one }, i) => ({ readingId, position: i + 1, type: "price" as const, priceOf, unchecked: one.verdict ? null : ("not_ours" as const), ...one })));
  }
  return { by, siteId, runId, answers, questions: ids };
}
const figureOf = async (siteId: string, name: string) => (await analysisOf(siteId))!.figures.find((one) => one.name === name)!.searched;
const PRICE = { quote: "naprawa ekspresu za 199 zł", value: "199 zł", verdict: "stale" } satisfies Said;
const OURS = { text: "W Krakowie polecam Serwis Kowalski, naprawa ekspresu za 199 zł.", recommended: ["Serwis Kowalski"], said: [PRICE] } satisfies Given;

it("[R.7] a person judges a statement once for all answers that make it, and takes it back", async () => {
  const { by, siteId, answers } = await read("claims.example", [OURS, { ...OURS, repetition: 2 }]);
  const [claim] = (await analysisOf(siteId))!.claims;
  expect(claim).toMatchObject({ value: "199 zł", verdict: "stale", decided: null });
  expect(claim.in.map(({ answerId }) => answerId).sort()).toEqual([...answers].sort());
  expect(await figureOf(siteId, "facts_correct")).toMatchObject({ fraction: { hits: 0, of: 2 }, decided: 0 });

  expect(await decide(siteId, by, { statements: claim.in, verdict: "correct" })).toEqual({ ok: true });
  expect(await figureOf(siteId, "facts_correct")).toMatchObject({ fraction: { hits: 2, of: 2 }, decided: 2 });
  expect((await analysisOf(siteId))!.claims[0]).toMatchObject({ verdict: "correct", decided: { by: expect.any(String) } });
  // The price of somebody else is no fact about the firm.
  expect(await decide(siteId, by, { statements: claim.in, verdict: "market" })).toEqual({ ok: true });
  expect(await figureOf(siteId, "facts_correct")).toEqual({ state: "none" });
  expect(await decide(siteId, by, { statements: claim.in, verdict: "proposed" })).toEqual({ ok: true });
  expect(await db.$count(statementDecision)).toBe(0);
  expect(await figureOf(siteId, "facts_correct")).toMatchObject({ fraction: { hits: 0, of: 2 } });
});

it("[U.4] a share is among the figures only next to a competitor", async () => {
  const { siteId } = await read("alone.example", [OURS]);
  const names = async () => (await analysisOf(siteId))!.figures.map(({ name }) => name);
  expect(await names()).not.toContain("share_of_voice");
  await db.insert(firm).values({ siteId, name: "Serwis Nowak", host: "serwis-nowak.example", reason: "seen" });
  expect(await names()).toContain("share_of_voice");
});

it("[S.6] a stored verdict of an old price is read as correct when the register has the same amount", async () => {
  const { siteId } = await read("equal.example", [OURS]);
  const [known] = await db.insert(fact).values({ siteId, type: "price", value: "199,00 PLN", source: "owner", reference: "email", sourceDate: "2026-12-20" }).returning();
  await db.update(answerStatement).set({ factId: known.id });
  expect((await analysisOf(siteId))!.claims[0]).toMatchObject({ value: "199 zł", verdict: "correct", decided: null });
});

it("[R.14] nobody decides about an answer of another site or a statement that is not there", async () => {
  const one = await read("one.example", [OURS]);
  const other = await read("other.example", [OURS]);
  const [claim] = (await analysisOf(other.siteId))!.claims;
  expect(await decide(one.siteId, one.by, { statements: claim.in, verdict: "correct" })).toEqual({ ok: false, error: "statement_changed" });
  expect(await decide(other.siteId, one.by, { statements: [{ answerId: other.answers[0], key: "price|something else" }], verdict: "correct" })).toEqual({ ok: false, error: "statement_changed" });
  expect(await rule(one.siteId, one.by, other.answers[0], false)).toEqual({ ok: false, error: "answer_gone" });
  expect(await typeDomain(one.siteId, one.by, { host: "nowhere.example", type: "forum" })).toEqual({ ok: false, error: "not_found" });
  expect(await db.$count(statementDecision)).toBe(0);
});

it("[R.7] a decision about one amount says nothing about another one in the same sentence", async () => {
  const quote = "przegląd 250 zł, wynajem 90 zł";
  const { by, siteId } = await read("two.example", [{ text: `W Krakowie Serwis Kowalski: ${quote}.`, said: [{ quote, value: "250 zł", verdict: "stale" }, { quote, value: "90 zł", verdict: "stale" }] }]);
  const claim = (await analysisOf(siteId))!.claims.find(({ value }) => value === "250 zł")!;
  await decide(siteId, by, { statements: claim.in, verdict: "correct" });
  expect((await analysisOf(siteId))!.claims.map(({ value, verdict }) => [value, verdict]).sort()).toEqual([["250 zł", "correct"], ["90 zł", "stale"]]);
});

it("[R.7] the same wrong amount for two services is two claims, though both cost the same", async () => {
  const { siteId, runId } = await read("same.example", [{ text: "W Krakowie Serwis Kowalski: przegląd 199 zł, wynajem 199 zł." }]);
  const [{ id: readingId }] = await db.select().from(answerReading).where(eq(answerReading.runId, runId));
  for (const [i, subject] of ["Przegląd", "Wynajem"].entries()) {
    const [{ id: factId }] = await db.insert(fact).values({ siteId, type: "price", subject, value: "250 zł", source: "owner", reference: "rozmowa", sourceDate: "2026-12-01" }).returning();
    await db.insert(answerStatement).values({ readingId, position: i + 1, type: "price", priceOf: "firm", quote: `${subject.toLowerCase()} 199 zł`, value: "199 zł", verdict: "stale", factId });
  }
  expect((await analysisOf(siteId))!.claims.map(({ known }) => known!.subject).sort()).toEqual(["Przegląd", "Wynajem"]);
});

it("[E.3] a newer cycle takes the screen over only when it has ended with answers", async () => {
  const { siteId, runId, questions } = await read("cycle.example", [OURS]);
  const [{ id: cycle }] = await db.insert(run).values({ siteId, kind: "cycle", status: "running", questionSetId: (await db.select().from(questionSet).where(eq(questionSet.siteId, siteId)))[0].id }).returning();
  await db.insert(answer).values({ siteId, runId: cycle, questionId: questions.buying, platform: "gemini", origin: "app", repetition: 1, attempt: 1, state: "valid", basis: "searched", text: "Polecam kogoś innego.", language: "pl", answeredAt: new Date() });
  const shown = async () => [(await analysisOf(siteId))!.measured.run.id, (await lastAnswered(siteId))!.id];
  expect(await shown()).toEqual([runId, runId]);
  await db.update(run).set({ status: "partial" }).where(eq(run.id, cycle));
  expect(await shown()).toEqual([cycle, cycle]);
  // One that failed before it asked anything takes nothing away.
  await db.insert(run).values({ siteId, kind: "cycle", status: "failed", questionSetId: (await db.select().from(questionSet).where(eq(questionSet.siteId, siteId)))[0].id });
  expect(await shown()).toEqual([cycle, cycle]);
});

it("[W8c] what ran later changes nothing in the figures of one run", async () => {
  const { siteId, runId, questions } = await read("later.example", [OURS]);
  const mention = { part: "named google", value: { total: 3 }, at: new Date() };
  await db.insert(mentionData).values({ runId, ...mention });
  const before = await analysisOf(siteId, runId);
  const [set] = await db.select().from(questionSet).where(eq(questionSet.siteId, siteId));
  const [trial, analysis] = await db.insert(run).values([{ siteId, kind: "trial", status: "done", questionSetId: set.id }, { siteId, kind: "analysis", status: "running" }]).returning();
  await db.insert(answer).values({ siteId, runId: trial.id, questionId: questions.buying, platform: "gemini", origin: "app", repetition: 1, attempt: 1, state: "valid", basis: "searched", text: "Polecam kogoś innego.", language: "pl", answeredAt: new Date() });
  await db.insert(mentionData).values({ runId: analysis.id, ...mention, value: { total: 9 } });
  expect((await analysisOf(siteId))!.measured.run.id).toBe(trial.id);
  expect(await analysisOf(siteId, runId)).toEqual(before);
  expect(before).toMatchObject({ works: false, measured: { run: { id: runId } } });
  expect(await analysisOf((await read("stranger.example", [OURS])).siteId, runId)).toBeNull();
});

it("[W5d] a source counts the firm only over answers that were read", async () => {
  const { siteId } = await read("sources.example", [{ text: "W Krakowie polecam Serwis Nowak.", treatment: "not_named", hosts: ["poradnik.example"] }, { repetition: 2, text: "Polecam kogoś w okolicy.", hosts: ["poradnik.example"], unread: true }]);
  expect((await analysisOf(siteId))!.domains.all).toMatchObject([{ host: "poradnik.example", answers: 2, named: 0, placed: 1 }]);
});

it("[W5b] what Google shows no answer to stands beside the count", async () => {
  const { siteId, runId, questions } = await read("none.example", [OURS]);
  await db.insert(answer).values({ siteId, runId, questionId: questions.buying, platform: "google_overview", origin: "search", repetition: 1, attempt: 1, state: "none", language: "pl", answeredAt: new Date() });
  const { report, measured } = (await analysisOf(siteId))!;
  expect(cellOf(report.answers, measured, questions.buying, "google_overview")).toMatchObject({ of: 0, none: 1, missing: 2 });
});

it("[X.4] a list of others and a word about one answer change every figure at once, the noise too", async () => {
  const { by, siteId, answers } = await read("names.example", [1, 2, 3].map((repetition) => ({ ...OURS, repetition, text: repetition === 1 ? "Polecam Serwis Kowalski Gdańsk, blisko Krakowa." : OURS.text, said: [] })));
  expect(await figureOf(siteId, "buying_presence")).toMatchObject({ fraction: { hits: 3, of: 3 } });
  expect(await addLookalike(siteId, by, { kind: "words", value: "Serwis Kowalski Gdańsk" })).toEqual({ ok: true });
  expect(await figureOf(siteId, "buying_presence")).toMatchObject({ fraction: { hits: 2, of: 3 }, noise: 1 });
  expect(await rule(siteId, by, answers[0], true)).toEqual({ ok: true });
  expect(await figureOf(siteId, "buying_presence")).toMatchObject({ fraction: { hits: 3, of: 3 } });
  expect(await rule(siteId, by, answers[1], false)).toEqual({ ok: true });
  expect(await figureOf(siteId, "buying_presence")).toMatchObject({ fraction: { hits: 2, of: 3 } });
  for (const id of answers) await rule(siteId, by, id, null);
  await dropLookalike(siteId, { kind: "words", value: "Serwis Kowalski Gdańsk" });
  expect(await figureOf(siteId, "buying_presence")).toMatchObject({ fraction: { hits: 3, of: 3 }, noise: 0 });
  // Its own name or website on the list would take away every hit.
  expect(await addLookalike(siteId, by, { kind: "words", value: "serwis kowalski" })).toEqual({ ok: false, error: "lookalike_is_us" });
  expect(await addLookalike(siteId, by, { kind: "host", value: "https://names.example/kontakt" })).toEqual({ ok: false, error: "lookalike_is_us" });
  expect(await addLookalike(siteId, by, { kind: "host", value: "not an address" })).toEqual({ ok: false, error: "address_invalid" });
});

it("[W5b] an answer that is not read or missing is told apart, and buying figures wait for three repetitions", async () => {
  const { siteId, questions } = await read("cells.example", [OURS, { ...OURS, repetition: 2, unread: true }, { basket: "brand", text: "Nie znalazłem informacji o firmie Serwis Kowalski.", treatment: "unknown" }]);
  expect(await figureOf(siteId, "buying_presence")).toEqual({ state: "few" });
  expect(await figureOf(siteId, "brand_presence")).toMatchObject({ fraction: { hits: 0, of: 1 } });
  const { report, measured } = (await analysisOf(siteId))!;
  expect(cellOf(report.answers, measured, questions.buying, "chatgpt")).toMatchObject({ hits: 1, of: 1, unread: 1 });
  expect(cellOf(report.answers, measured, questions.brand, "chatgpt")).toMatchObject({ hits: 0, of: 1, unread: 0 });
});

it("[W5b] a field of a buying question counts recommendations, and the fields add up to the figure", async () => {
  const { siteId, runId, questions } = await read("sum.example", [OURS, { ...OURS, repetition: 2, recommended: [] }, { ...OURS, repetition: 3, text: "Polecam Serwis Nowak.", treatment: "not_named", recommended: ["Serwis Nowak"], said: [] }]);
  // Both recommend the firm, but the first was given without a search and does not count among those that searched.
  for (const repetition of [1, 2]) {
    const [{ id: answerId }] = await db.insert(answer).values({ siteId, runId, questionId: questions.buying, platform: "gemini", origin: "app", repetition, attempt: 1, state: "valid", basis: repetition === 1 ? "memory" : "searched", text: OURS.text, language: "pl", answeredAt: new Date() }).returning();
    await db.insert(answerReading).values({ siteId, answerId, runId, model: "example/reader", promptVersion: 1, madeWith: "one", refused: false, treatment: "described", quote: null, recommended: [{ name: "Serwis Kowalski", quote: "Serwis Kowalski" }] });
  }
  const { report, measured } = (await analysisOf(siteId))!;
  const [chatgpt, gemini] = (["chatgpt", "gemini"] as const).map((platform) => cellOf(report.answers, measured, questions.buying, platform));
  expect(chatgpt).toMatchObject({ hits: 1, of: 3, memory: 0 });
  expect(gemini).toMatchObject({ hits: 1, of: 1, memory: 1 });
  expect(await figureOf(siteId, "answers_recommended")).toMatchObject({ fraction: { hits: chatgpt.hits + gemini.hits, of: chatgpt.of + gemini.of } });
  expect(await figureOf(siteId, "buying_presence")).toMatchObject({ fraction: { hits: 3, of: 4 } });
});

it("[W5d] a domain shows how often it is a source and how often the firm is named there; a person types it", async () => {
  const { by, siteId } = await read("domains.example", [{ ...OURS, hosts: ["poradnik.example", "domains.example"] }, { text: "Polecam Serwis Nowak.", treatment: "not_named", recommended: ["Serwis Nowak"], repetition: 2, hosts: ["poradnik.example"] }]);
  const before = (await analysisOf(siteId))!.domains;
  expect(before).toMatchObject({ untyped: 1, own: { cited: 1, of: 2 }, all: [{ host: "poradnik.example", type: null, answers: 2, named: 1 }] });
  expect(await typeDomain(siteId, by, { host: "poradnik.example", type: "guide" })).toEqual({ ok: true });
  expect((await analysisOf(siteId))!.domains).toMatchObject({ untyped: 0, all: [{ type: "guide", typedBy: "member" }] });
});

it("[W4b] the kind of a website that Google showed for this site can be corrected, and no other", async () => {
  const [one, other] = [await read("shown.example", []), await read("unshown.example", [])];
  await db.insert(siteProbe).values({ siteId: one.siteId, runId: one.runId, kind: "phrase", address: "naprawa ekspresu", facts: { organic: [{ rank: 1, host: "katalog.example", url: "https://katalog.example/" }] }, at: new Date() });
  expect(await typeDomain(other.siteId, other.by, { host: "katalog.example", type: "directory" })).toEqual({ ok: false, error: "not_found" });
  expect(await typeDomain(one.siteId, one.by, { host: "katalog.example", type: "directory" })).toEqual({ ok: true });
  expect(await db.select({ type: sourceDomain.type, typedBy: sourceDomain.typedBy }).from(sourceDomain)).toEqual([{ type: "directory", typedBy: "member" }]);
});

/** An analysis that ended after point zero: another model read the same answers, and the website has another title. */
async function readLater(siteId: string, answers: string[]) {
  const [{ id: later }] = await db.insert(run).values({ siteId, kind: "analysis", status: "done", createdAt: new Date(Date.now() + 60_000) }).returning({ id: run.id });
  for (const answerId of answers) await db.insert(answerReading).values({ siteId, answerId, runId: later, model: "example/newer", promptVersion: 2, madeWith: "two", refused: false, treatment: "not_named", quote: null, recommended: [], readAt: new Date(Date.now() + 60_000) });
  return later;
}

it("[W8c] a later reading by another model, with another title on the website, leaves the report of point zero as it was", async () => {
  const { by, siteId, runId, answers } = await read("reread.example", [OURS, { ...OURS, repetition: 2 }, { ...OURS, repetition: 3 }]);
  const address = "/oferta";
  await db.insert(answerSource).values({ answerId: answers[0], position: 1, url: `https://reread.example${address}`, host: "reread.example", title: "Naprawa ekspresów", cited: true });
  const [{ id: pageId }] = await db.insert(page).values({ siteId, address, kind: "offer", studied: true }).returning({ id: page.id });
  const titled = (of: string, title: string, at = new Date()) => db.insert(pageReading).values({ siteId, runId: of, pageId, address, how: "html" as const, title, at });
  await titled(runId, "Naprawa ekspresów");
  const before = (await analysisOf(siteId, runId))!;
  expect(before.report.chosen!.version.model).toBe("example/reader");
  expect(before.figures.find(({ name }) => name === "titles_fresh")!.searched).toMatchObject({ fraction: { hits: 1, of: 1 } });

  await titled(await readLater(siteId, answers), "Serwis i przeglądy", new Date(Date.now() + 60_000));
  // The screen speaks of the website and the answers as they are read now.
  const now = (await analysisOf(siteId))!;
  expect(now.report.chosen!.version.model).toBe("example/newer");
  expect(now.figures.find(({ name }) => name === "titles_fresh")!.searched).toMatchObject({ fraction: { hits: 0, of: 1 } });
  const after = (await analysisOf(siteId, runId))!;
  expect(after).toEqual(before);

  // The word of a person counts in both.
  await decide(siteId, by, { statements: after.claims[0].in, verdict: "correct" });
  expect((await analysisOf(siteId, runId))!.claims[0]).toMatchObject({ verdict: "correct", decided: {} });
});

it("[W8c] a point zero that no model could read speaks through the first run that read it", async () => {
  const { siteId, runId, answers } = await read("unread.example", [{ ...OURS, unread: true }]);
  expect((await analysisOf(siteId, runId))!.report.chosen).toBeNull();
  await readLater(siteId, answers);
  expect((await analysisOf(siteId, runId))!.report).toMatchObject({ isOwn: false, chosen: { version: { model: "example/newer" }, read: 1 } });
});
