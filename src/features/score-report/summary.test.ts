import { describe, expect, it } from "vitest";
import type { AnswerNow } from "@/features/answers/server";
import type { StagePoints } from "./rubric";
import { summaryOf } from "./summary";

type Given = { id?: string; repetition?: number; basis?: AnswerNow["basis"]; questionId?: string; basket?: AnswerNow["basket"]; standing?: AnswerNow["outcome"]["standing"]; recommended?: boolean; text?: string; quote?: string | null; said?: Partial<AnswerNow["statements"][number]>[] };
const answer = ({ id = "a", repetition = 1, basis = "searched", questionId = "q", basket = "buying", standing = "ours", recommended = false, text = "Serwis Kowalski naprawia ekspresy.", quote = null, said = [] }: Given): AnswerNow => ({
  id, basket, text, quote, question: "Kto?", questionId, position: 1, platform: "chatgpt", repetition, basis, rivals: [], verdicts: [], titles: [], sources: [], problem: null, isUs: null, answeredAt: new Date("2026-12-24T10:00:00Z"),
  outcome: { standing, recommended, described: standing === "ours", first: false, place: null, cited: false, found: false, list: [], matches: [] },
  statements: said.map((one) => ({ key: "k", type: "price", quote: "", value: "", priceOf: "firm", verdict: null, unchecked: null, known: null, decided: null, ...one })),
});
const stages = (...points: (0 | 1 | 2 | 3 | null)[]): StagePoints[] => points.map((one, i) => ({ stage: (i + 1) as 1, points: one, verdict: one === null ? null : "partial", decided: [], missing: [], unread: [] }));
const summary = (given: Given[], points = stages(2, 1, 3, 2, 2), first: { stage: number | null } | null = null, waiting = 0) => summaryOf({ answers: given.map(answer), stages: points, first, waiting });
const quoteOf = (...given: Given[]) => summary(given).said.quote;
const told = "Serwis Kowalski naprawia ekspresy.";

describe("[W8c] the first sentence quotes a stored answer", () => {
  it("a wrong statement comes first, with what the register says; then the answer asked by name", () => {
    const text = "Serwis Kowalski: **naprawa** za 199 zł.";
    const wrong = { id: "wrong", text, said: [{ quote: "naprawa za 199 zł", verdict: "stale" as const, known: { subject: "Naprawa", value: "250 zł" } }] };
    expect(quoteOf({ id: "buying", quote: told }, { id: "brand", basket: "brand", quote: told }, wrong)).toEqual({ answerId: "wrong", platform: "chatgpt", text: "naprawa za 199 zł", isCut: false, verdict: "stale", known: "250 zł" });
    expect(quoteOf({ id: "buying", quote: told }, { id: "brand", basket: "brand", quote: told })).toMatchObject({ answerId: "brand", verdict: null });
    expect(quoteOf({ id: "buying", quote: told })).toMatchObject({ answerId: "buying" });
  });
  it("the price of somebody else and another firm of the name are no words about ours", () => {
    const said = [{ quote: told, verdict: "invented" as const }];
    expect(quoteOf({ said: [{ ...said[0], priceOf: "market" }] }, { standing: "collision", said, quote: told })).toBeNull();
  });
  it("a very long quote is cut at a word, and one of 300 signs is not", () => {
    const long = Array.from({ length: 80 }, () => "ekspres").join(" ");
    const quote = quoteOf({ text: long, quote: long })!;
    expect(quote).toMatchObject({ isCut: true, text: expect.stringMatching(/ ekspres…$/) });
    expect(quote.text.length).toBeLessThanOrEqual(301);
    expect(long.startsWith(quote.text.slice(0, -1))).toBe(true);
    const whole = "a ".repeat(149) + "bb";
    expect(quoteOf({ text: whole, quote: whole })).toMatchObject({ isCut: false, text: whole });
  });
  it("words that do not stand in the answer are passed over for ones that do", () => {
    expect(quoteOf({ id: "made", said: [{ quote: "gwarancja 10 lat", verdict: "invented" }] }, { id: "real", quote: told })).toMatchObject({ answerId: "real" });
    expect(quoteOf({ quote: "gwarancja 10 lat" })).toBeNull();
  });
  it("a long quote is cut around the wrong value, however the value is written", () => {
    const [before, after] = ["ekspres ".repeat(60), " i jeszcze".repeat(60)];
    for (const [written, value] of [["naprawa za 1 299 zł brutto", "1 299 zł"], ["naprawa za 1.299 zł brutto", "1299 PLN"]]) {
      const quote = `${before}${written}${after}`;
      const { text, isCut } = quoteOf({ text: quote, said: [{ quote, value, verdict: "stale" }] })!;
      expect(isCut).toBe(true);
      expect(text).toContain(written);
      expect(text).toMatch(/^…ekspres .* i jeszcze.*…$/);
      expect(text.length).toBeLessThanOrEqual(302);
    }
    const end = `${before}naprawa za 199 zł`;
    expect(quoteOf({ text: end, said: [{ quote: end, value: "199 zł", verdict: "stale" }] })!.text).toMatch(/^…ekspres .*za 199 zł$/);
  });
});

describe("[W8c] the first sentence counts as the figures do", () => {
  const thrice = (...standings: Given[]): Given[] => standings.map((one, i) => ({ repetition: i + 1, ...one }));
  it("answers to buying questions that searched, of which it is known whose name stands in them", () => {
    const asked = thrice({ recommended: true }, {}, { standing: "absent" });
    const besides: Given[] = [{ basket: "brand" }, { basket: "informational" }, { basis: "memory" }, { standing: "uncertain" }, { standing: "unread" }];
    expect(summary([...asked, ...besides]).said.buying).toEqual({ state: "known", recommended: { hits: 1, of: 3 }, named: { hits: 2, of: 3 } });
    // An answer that names the firm only to say that it knows nothing does not name it for a customer.
    expect(summary(thrice({ standing: "unknown" }, { standing: "absent" }, { standing: "absent" })).said.buying).toMatchObject({ named: { hits: 0, of: 3 } });
  });
  it("fewer than three answers to one question are too few to say how often", () => {
    expect(summary([{ recommended: true }, { standing: "absent", repetition: 2 }]).said.buying).toEqual({ state: "few", of: 2 });
    expect(summary([{ questionId: "a" }, { questionId: "b" }, { questionId: "c" }]).said.buying).toEqual({ state: "few", of: 3 });
    expect(summary([{ standing: "unread" }]).said.buying).toEqual({ state: "none" });
  });
  it("says of how many answers it speaks and what was left out", () => {
    expect(summary([{ standing: "absent" }, { standing: "absent", basket: "brand" }, { standing: "uncertain" }, { standing: "unread" }, { standing: "unread" }]).said).toMatchObject({ counted: 2, isNamed: false, quote: null, leftOut: [{ why: "unread", count: 2 }, { why: "uncertain", count: 1 }] });
    expect(summary([{ standing: "unknown" }]).said).toMatchObject({ counted: 1, isNamed: true, leftOut: [] });
  });
});

describe("[W8c] where it stops and what to do first", () => {
  it("names the bottleneck, or the stages that nobody read", () => {
    expect(summary([]).stops).toMatchObject({ state: "known", stage: 2 });
    expect(summary([], stages(2, null, 3, 2, 2)).stops).toEqual({ state: "unknown", unread: [2] });
  });
  it("names the stage of the first task with today's points, and none that is full, unread or missing", () => {
    expect(summary([], undefined, { stage: 2 }).first).toEqual({ task: { stage: 2 }, lifts: { stage: 2, points: 1 } });
    expect(summary([], undefined, { stage: 3 }).first!.lifts).toBeNull();
    expect(summary([], stages(null, 1, 1, 1, 1), { stage: 1 }).first!.lifts).toBeNull();
    expect(summary([], undefined, { stage: null }).first!.lifts).toBeNull();
    expect(summary([]).first).toBeNull();
  });
});
