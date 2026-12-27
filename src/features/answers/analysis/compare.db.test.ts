import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, it } from "vitest";
import type { Compared } from "@/lib/comparison";
import type { Platform, Treatment } from "@/platform/db/answer-kinds";
import { db } from "@/platform/db/client";
import { answer, answerReading, answerSource, answerStatement, firm, mentionData, question, questionSet, run, runPlatform, site } from "@/platform/db/schema";
import { asked, newMember, newSite } from "@/test/sites";
import { compare } from "./compare";

beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

const [ABOUT, WHO, COST] = ["Co wiesz o firmie Serwis Kowalski?", "Kto naprawi ekspres w Krakowie?", "Ile kosztuje przegląd ekspresu?"];
type Given = { question?: string; platform?: Platform; repetition?: number; city?: string; text?: string; names?: string[]; treatment?: Treatment; cites?: string[]; wrong?: string; correct?: string; unread?: true };
const US = "Serwis Kowalski";
const OURS = { text: "W Krakowie polecam Serwis Kowalski.", names: [US] } satisfies Given;
const NAMED = { text: "W Krakowie działa Serwis Kowalski." } satisfies Given;
const OTHER = { text: "Polecam Serwis Nowak.", names: ["Serwis Nowak"], treatment: "not_named" } satisfies Given;
/** One answer three times over; `more` changes one of them. */
const thrice = (one: Given, ...more: Given[]) => [1, 2, 3].map((repetition, i) => ({ ...one, ...more[i], repetition }));

/** A site whose measurements are given answer by answer. */
async function measuring() {
  const by = await newMember();
  const { id: siteId } = await newSite("kowalski.example", { brand: US, city: "Kraków", services: ["Naprawa ekspresu"], confirmedAt: new Date(), confirmedBy: by });
  let [version, day] = [0, 0];
  const worded = new Map<string, typeof question.$inferInsert>();
  const newSet = async (texts: string[]) => {
    const [{ id }] = await db.insert(questionSet).values({ siteId, version: ++version }).returning();
    const ids = new Map<string, string>();
    for (const [i, text] of texts.entries()) {
      const row = worded.get(text) ?? (await asked(siteId, id, i + 1, text));
      worded.set(text, row);
      ids.set(text, (await db.insert(question).values({ ...row, questionSetId: id, position: i + 1, basket: text === ABOUT ? "brand" : "buying" }).returning())[0].id);
    }
    await db.update(questionSet).set({ approvedAt: new Date(), approvedBy: by }).where(eq(questionSet.id, id));
    return { id, ids };
  };
  const first = await newSet([ABOUT, WHO, COST]);
  const measure = async (given: Given[], { kind = "cycle" as "point_zero" | "cycle", set = first, model = "example/reader", asks = "example/asked" } = {}) => {
    const at = new Date(Date.UTC(2026, 9, ++day));
    const [{ id: runId }] = await db.insert(run).values({ siteId, kind, status: "done", questionSetId: set.id, createdAt: at }).returning();
    await db.insert(runPlatform).values({ runId, platform: "claude", state: "ready", model: asks, language: "pl" });
    for (const { question: text = WHO, platform = "chatgpt", repetition = 1, city = "Kraków", text: words = NAMED.text, names = [], treatment = "described", cites = [], wrong, correct, unread } of given) {
      const [{ id: answerId }] = await db.insert(answer).values({ siteId, runId, questionId: set.ids.get(text)!, platform, origin: "app", repetition, attempt: 1, state: "valid", basis: platform.endsWith("_memory") ? "memory" : "searched", text: words, country: "PL", city, language: "pl", answeredAt: at }).returning();
      if (cites.length) await db.insert(answerSource).values(cites.map((url, i) => ({ answerId, position: i + 1, url, host: new URL(url).host, title: null, cited: true })));
      if (unread) continue;
      const [{ id: readingId }] = await db.insert(answerReading).values({ siteId, answerId, runId, model, promptVersion: 1, madeWith: "one", treatment, recommended: names.map((name) => ({ name, quote: name })), readAt: at }).returning();
      const value = wrong ?? correct;
      if (value) await db.insert(answerStatement).values({ readingId, position: 1, type: "price", priceOf: "firm", quote: `naprawa za ${value}`, value, verdict: wrong ? "stale" : "correct" });
    }
    return runId;
  };
  return { siteId, newSet, measure, zero: (given: Given[], more = {}) => measure(given, { kind: "point_zero", ...more }) };
}
function ok(found: Compared) {
  if (found.state !== "ok") throw new Error(found.state);
  return found;
}
const figureIn = ({ figures }: Pick<Extract<Compared, { state: "ok" }>, "figures">, metric: string) => figures.find((one) => one.metric === metric);

it("[R.14] the same answers are no change, and neither is a difference that point zero has among its own repetitions", async () => {
  const { siteId, zero, measure } = await measuring();
  const first = await zero([...thrice(OURS, {}, {}, OTHER), ...thrice(NAMED).map((one) => ({ ...one, question: ABOUT }))]);
  const same = await measure([...thrice(OURS, {}, {}, OTHER), { ...NAMED, question: ABOUT }]);
  const found = ok(await compare(siteId, first, same));
  expect(found.pairs).toEqual({ shared: 2, of: 2 });
  expect(figureIn(found, "buying_presence")).toMatchObject({ then: { hits: 2, of: 3 }, now: { hits: 2, of: 3 }, noise: 1, side: "same" });
  // Asked once in a cycle and three times at point zero, a share stays a share.
  expect(figureIn(found, "brand_presence")).toMatchObject({ then: { hits: 3, of: 3 }, now: { hits: 1, of: 1 }, noise: 0, side: "same" });
  expect(found.figures.concat(found.questions.flatMap(({ figures }) => figures)).filter(({ side }) => side === "better" || side === "worse")).toEqual([]);
  // One answer less of three lies within the whole of its spread.
  expect(figureIn(ok(await compare(siteId, first, await measure(thrice(OURS, OTHER, OTHER, OTHER)))), "buying_presence")).toMatchObject({ now: { hits: 0, of: 3 }, side: "same" });
  // A measurement held against itself gives its own figures.
  expect(figureIn(ok(await compare(siteId, same, same)), "buying_presence")).toMatchObject({ then: { hits: 2, of: 3 }, now: { hits: 2, of: 3 }, side: "same" });
});

it("[R.14] [E.8] figures that add up baskets do not move because a cycle asks about the firm once", async () => {
  const { siteId, zero, measure } = await measuring();
  const brand = (one: Given) => thrice({ ...one, question: ABOUT });
  const said = { ...NAMED, cites: ["https://kowalski.example/oferta"], correct: "250 zł" };
  const first = await zero([...brand(said), ...thrice({ ...OURS, wrong: "199 zł" })]);
  const same = ok(await compare(siteId, first, await measure([brand(said)[0], ...thrice({ ...OURS, wrong: "199 zł" })])));
  // One answer of four, and not three of six against one of four.
  expect(figureIn(same, "own_cited")).toMatchObject({ then: { hits: 1, of: 4 }, now: { hits: 1, of: 4 }, noise: 0, side: "same" });
  expect(same.levels.found.side).toBe("same");
  expect(figureIn(same, "facts_correct")).toMatchObject({ then: { hits: 1, of: 4 }, now: { hits: 1, of: 4 }, side: "same" });
  expect(figureIn(ok(await compare(siteId, first, await measure([brand(NAMED)[0], ...thrice(OURS)]))), "own_cited")).toMatchObject({ then: { hits: 1, of: 4 }, now: { hits: 0, of: 4 }, side: "worse" });
});

it("[R.14] the noise of such a figure is that of the same mix", async () => {
  const { siteId, zero, measure } = await measuring();
  const cites = ["https://kowalski.example/oferta"];
  const first = await zero([...thrice({ ...NAMED, question: ABOUT }, { cites }), ...thrice(OURS)]);
  // A question about the firm has one answer of four here, so one that cites the website moves the share by a quarter and not by a half.
  expect(figureIn(ok(await compare(siteId, first, await measure([{ ...NAMED, question: ABOUT }, ...thrice(OURS)]))), "own_cited")).toMatchObject({ then: { hits: 1, of: 4 }, now: { hits: 0, of: 4 }, noise: 0.25, side: "same" });
});

it("[O.7] a move beyond the noise is told at its level: a source, named, recommended, first", async () => {
  const { siteId, zero, measure } = await measuring();
  const first = await zero(thrice({ ...OURS, cites: ["https://kowalski.example/oferta"] }));
  const { levels, figures } = ok(await compare(siteId, first, await measure(thrice(NAMED))));
  expect(levels).toMatchObject({ found: { side: "worse", now: { hits: 0, of: 3 } }, mentioned: { side: "same", now: { hits: 3, of: 3 } }, recommended: { side: "worse", then: { hits: 3, of: 3 }, now: { hits: 0, of: 3 } } });
  // Three answers are too few to speak of a place.
  expect(levels.first).toMatchObject({ then: { hits: 3, of: 3 }, now: { hits: 0, of: 3 }, side: null });
  expect(figureIn({ figures }, "answers_recommended")!.side).toBe("worse");
  // A free place is neither good nor bad, and next to no competitor there is no share.
  expect(figureIn({ figures }, "answers_vacant")).toMatchObject({ now: { hits: 3, of: 3 }, side: null });
  expect(figureIn({ figures }, "share_of_voice")).toBeUndefined();
});

it("[O.7] a page is credited only with the questions whose answers got better and cite it", async () => {
  const { siteId, zero, measure } = await measuring();
  const first = await zero([...thrice(OTHER), ...thrice(OURS).map((one) => ({ ...one, question: COST }))]);
  const now = await measure([...thrice({ ...OURS, cites: ["https://kowalski.example/oferta?utm_source=chatgpt.com"] }), ...thrice({ ...NAMED, text: "Serwis Kowalski, Kraków: https://kowalski.example/cennik." }).map((one) => ({ ...one, question: COST }))]);
  const { cited, questions } = ok(await compare(siteId, first, now));
  const keyOf = (text: string) => questions.find((one) => one.question === text)!.key;
  // The price list is cited too, by answers that stopped recommending the firm.
  expect(cited).toEqual([{ page: "kowalski.example/cennik", answers: 3, better: [] }, { page: "kowalski.example/oferta", answers: 3, better: [keyOf(WHO)] }]);
});

it("takes only the pairs that both measurements have: another question, a platform that is gone, another city, an answer nobody read", async () => {
  const { siteId, zero, measure, newSet } = await measuring();
  const first = await zero([...thrice(OURS), ...thrice(OTHER).map((one) => ({ ...one, platform: "gemini" as const })), ...thrice(OTHER).map((one) => ({ ...one, question: COST })), ...thrice(OTHER).map((one) => ({ ...one, platform: "claude" as const }))]);
  const set = await newSet([WHO, "Gdzie wynająć ekspres do biura?"]);
  const cycle = await measure([...thrice(OURS), ...thrice(OTHER).map((one) => ({ ...one, question: "Gdzie wynająć ekspres do biura?" })), ...thrice(OTHER).map((one) => ({ ...one, platform: "claude" as const, city: "Gdańsk" })), { ...NAMED, platform: "gemini", unread: true }], { set });
  const found = ok(await compare(siteId, first, cycle));
  // Four of point zero, and of the cycle the new question and the other city.
  expect(found.pairs).toEqual({ shared: 1, of: 6 });
  // Of point zero the price, the city and the answer nobody read are not known now.
  expect(found.gone).toHaveLength(3);
  expect(found.questions.map((one) => one.question)).toEqual([WHO]);
  expect(figureIn(found, "buying_presence")).toMatchObject({ then: { hits: 3, of: 3 }, now: { hits: 3, of: 3 }, side: "same" });
  // One answer of three came: its count is there, and no word.
  expect(figureIn(ok(await compare(siteId, first, await measure([OTHER]))), "buying_presence")).toMatchObject({ now: { hits: 0, of: 1 }, side: null });
  expect(await compare(siteId, first, await measure(thrice(OURS).map((one) => ({ ...one, city: "Gdańsk" }))))).toEqual({ state: "nothing_shared" });
  expect(await compare(siteId, first, await measure([{ ...OURS, unread: true }]))).toEqual({ state: "unread" });
  expect(await compare((await newSite("other.example")).id, first, cycle)).toEqual({ state: "unread" });
});

it("[L.2] what another model read is not compared, and its spread is no noise of these", async () => {
  const { siteId, zero, measure } = await measuring();
  const first = await zero(thrice(OURS));
  const [one, other] = [await measure(thrice(OTHER), { model: "example/newer" }), await measure(thrice(OURS), { model: "example/newer", asks: "example/asked-2" })];
  expect(await compare(siteId, first, one)).toEqual({ state: "reading_differs" });
  const found = ok(await compare(siteId, one, other));
  expect(figureIn(found, "buying_presence")).toMatchObject({ then: { hits: 0, of: 3 }, now: { hits: 3, of: 3 }, noise: null, side: null });
  expect(found.models).toEqual([{ platform: "claude", then: "example/asked", now: "example/asked-2" }]);
});

it("a model asked three times at point zero and once in a cycle is held against its answers to the same time", async () => {
  const { siteId, zero, measure } = await measuring();
  const memory = (platform: Platform, ...known: number[]) => [1, 2, 3].map((repetition): Given => ({ ...NAMED, question: ABOUT, platform, repetition, treatment: known.includes(repetition) ? "described" : "unknown" }));
  const first = await zero([...memory("chatgpt_memory", 1, 2, 3), ...memory("gemini_memory", 3)]);
  const cycle = await measure([memory("chatgpt_memory", 1)[0], memory("gemini_memory")[0]]);
  expect(figureIn(ok(await compare(siteId, first, cycle)), "models_remember")).toMatchObject({ basis: "memory", then: { hits: 1, of: 2 }, now: { hits: 1, of: 2 }, side: "same" });
});

it("a firm that only one measurement proves to be a competitor counts in both", async () => {
  const { siteId, zero, measure } = await measuring();
  const both = { ...OURS, text: "W Krakowie polecam Serwis Kowalski i Ekspres Plus.", names: [US, "Ekspres Plus"] };
  const at = (one: Given, text: string) => thrice(one).map((given) => ({ ...given, question: text }));
  const first = await zero([...at(both, WHO), ...at(OURS, COST)]);
  const share = figureIn(ok(await compare(siteId, first, await measure([...at(both, WHO), ...at(both, COST)]))), "share_of_voice");
  expect(share).toMatchObject({ then: { hits: 6, of: 9 }, now: { hits: 6, of: 12 } });
  await db.insert(firm).values({ siteId, name: "Ekspres Plus", host: "ekspres-plus.example", reason: "seen" });
  expect(figureIn(ok(await compare(siteId, first, first)), "share_of_voice")).toMatchObject({ then: { hits: 6, of: 9 } });
});

it("[F9.1] a wrong fact is new only when the measurement before did not have it, and it is told once", async () => {
  const { siteId, zero, measure } = await measuring();
  const first = await zero([...thrice({ ...OURS, wrong: "199 zł" }), { ...NAMED, question: ABOUT, correct: "250 zł" }]);
  const wrongIn = async (...given: Given[]) => ok(await compare(siteId, first, await measure(given))).wrong;
  expect(await wrongIn(...thrice({ ...OURS, wrong: "199,00 PLN" }))).toEqual([]);
  const [found, ...more] = await wrongIn(...thrice({ ...OURS, wrong: "120 zł" }));
  expect(found).toMatchObject({ key: "price 120", value: "120 zł", platform: "chatgpt", question: WHO, known: null, quote: "naprawa za 120 zł", answerId: expect.any(String), pairs: [expect.stringContaining("chatgpt")] });
  expect(more).toEqual([]);
  // It was right then, and is not any more.
  expect(await wrongIn({ ...OURS, wrong: "250 zł" })).toMatchObject([{ value: "250 zł" }]);
  // Nobody could judge it then, so nobody knows that it is new.
  await db.update(answerStatement).set({ verdict: null, unchecked: "not_confirmed" }).where(eq(answerStatement.value, "250 zł"));
  expect(await wrongIn({ ...OURS, wrong: "250 zł" })).toEqual([]);
});

it("[F8.10] the firm in the answers of each source, then and now", async () => {
  const { siteId, zero, measure } = await measuring();
  const [guide, forum] = ["https://poradnik.example/a", "https://forum.example/b"];
  const first = await zero(thrice({ ...OTHER, cites: [guide, "https://kowalski.example/"] }));
  const { domains } = ok(await compare(siteId, first, await measure(thrice({ ...OURS, cites: [guide] }, {}, { ...OTHER, cites: [guide, forum] }))));
  expect(domains).toEqual([{ host: "poradnik.example", then: { hits: 0, of: 3 }, now: { hits: 2, of: 3 } }, { host: "forum.example", then: { hits: 0, of: 0 }, now: { hits: 0, of: 1 } }]);
});

it("[F8.11] mentions in the database stand side by side, and what was not read or not found is not zero", async () => {
  const { siteId, zero, measure } = await measuring();
  const [first, cycle] = [await zero(thrice(OURS)), await measure(thrice(OURS))];
  const said = (runId: string, part: string, mentions: number | null) => ({ runId, part, at: new Date(), value: mentions === null ? { state: "empty", about: US, country: "PL" } : { state: "found", about: US, country: "PL", rows: [{ key: US, mentions }] } });
  await db.insert(mentionData).values([said(first, "named google", 4), said(cycle, "named google", 9), said(first, "named chat_gpt", null), said(cycle, "named chat_gpt", 2), said(cycle, "compared google", 7)]);
  expect(ok(await compare(siteId, first, cycle)).mentions).toEqual([{ name: "Serwis Kowalski (ChatGPT)", then: null, now: 2 }, { name: "Serwis Kowalski (Google)", then: 4, now: 9 }]);
});
