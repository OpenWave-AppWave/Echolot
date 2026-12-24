import { describe, expect, it } from "vitest";
import type { LocalBusiness } from "@/platform/db/answer-kinds";
import { figure, FIGURES, isRepeated, type Judged, noiseOf, partsOf, rankBasis, vacancies } from "./figures";
import { cites, type Firm, type Given, outcomeOf } from "./outcome";

const FIRM: Firm = { names: { names: ["Serwis Kowalski"], context: ["Kraków", "Naprawa ekspresu"], notUs: [] }, own: [{ host: "kowalski.example", basePath: "" }], notUs: ["inny-kowalski.example"] };
const reading = (names: string[] = [], more: Partial<NonNullable<Given["reading"]>> = {}) => ({ refused: false, treatment: "described" as const, recommended: names.map((name) => ({ name, quote: name })), verdicts: [], ...more });
const given = (more: Partial<Given> = {}): Given => ({ text: "W Krakowie polecam Serwis Nowak i Serwis Kowalski.", businesses: [], sources: [], basket: "buying", reading: reading(["Serwis Nowak", "Serwis Kowalski"]), isUs: null, ...more });
const outcome = (more: Partial<Given> = {}) => outcomeOf(given(more), FIRM);
const card = (title: string, url: string | null = null): LocalBusiness => ({ title, url, rating: null, votes: null });

describe("[O.1] named, recommended, cited and first are four things", () => {
  it("the place comes from the list, counted by code", () => {
    expect(outcome()).toMatchObject({ standing: "ours", recommended: true, first: false, cited: false });
    expect(outcome({ reading: reading(["Serwis Kowalski", "Serwis Nowak"]) })).toMatchObject({ recommended: true, first: true });
  });
  it("a warning names the firm and recommends it not", () => {
    expect(outcome({ text: "W Krakowie unikaj firmy Serwis Kowalski.", reading: reading([]) })).toMatchObject({ standing: "ours", recommended: false });
  });
  it("cited without being named, and named without being cited", () => {
    const source = { url: "https://www.kowalski.example/cennik?utm_source=chatgpt.com", host: "kowalski.example", cited: true };
    expect(outcome({ text: "Przegląd kosztuje 200 zł.", sources: [source], reading: reading([]) })).toMatchObject({ standing: "absent", cited: true });
    expect(outcome()).toMatchObject({ standing: "ours", cited: false });
    expect(outcome({ sources: [{ ...source, cited: false }] })).toMatchObject({ cited: false, found: true });
  });
  it("[D.6] a link in the text is a citation for the whole website and for one page alike", () => {
    const text = "Cennik: https://kowalski.example/cennik. Zobacz też (https://kowalski.example/o-nas).";
    expect(outcome({ text })).toMatchObject({ cited: true });
    const names = (page: string) => cites({ text, sources: [] }, (url) => url === `https://kowalski.example${page}`);
    expect([names("/cennik"), names("/o-nas"), names("/kontakt")]).toEqual([true, true, false]);
    expect(cites({ text: "", sources: [{ url: "https://kowalski.example/cennik", host: "kowalski.example", cited: false }] }, () => true)).toBe(false);
  });
  it("the cards of local firms are a part of the answer", () => {
    expect(outcome({ text: "Oto firmy w Krakowie.", businesses: [card("Serwis Nowak"), card("Serwis Kowalski", "https://kowalski.example/")], reading: reading([], { treatment: "not_named" }) })).toMatchObject({ standing: "ours", recommended: true, first: false, list: ["Serwis Nowak", "Serwis Kowalski"] });
    expect(outcome({ text: "Oto firmy.", businesses: [card("Serwis Kowalski", "https://inny-kowalski.example/")], reading: reading([], { treatment: "not_named" }) }).recommended).toBe(false);
  });
});

describe("[O.5] whose name it is", () => {
  it("a collision that the model missed is no hit: without anything of ours beside it the name is uncertain", () => {
    expect(outcome({ text: "Serwis Kowalski z Gdańska naprawia pralki.", reading: reading(["Serwis Kowalski"]) })).toMatchObject({ standing: "uncertain", recommended: false, first: false });
    expect(outcome({ text: "Serwis Kowalski jest dobry.", reading: reading([], { verdicts: ["correct"] }) }).standing).toBe("ours");
  });
  it("a collision clears everything, and a person has the last word both ways", () => {
    const other = { reading: reading(["Serwis Kowalski"], { treatment: "other_firm" as const }) };
    expect(outcome(other)).toMatchObject({ standing: "collision", described: false, recommended: false, first: false });
    expect(outcome({ ...other, isUs: true })).toMatchObject({ standing: "ours", described: true, recommended: true, first: true });
    expect(outcome({ isUs: false })).toMatchObject({ standing: "collision", recommended: false });
  });
  it("to say that nothing is known is not to describe", () => {
    expect(outcome({ basket: "brand", text: "Nie znalazłem informacji o firmie Serwis Kowalski w Krakowie.", reading: reading([], { treatment: "unknown" }) })).toMatchObject({ standing: "unknown", described: false });
  });
  it("a refusal and an answer that nobody read say nothing", () => {
    expect(outcome({ reading: reading([], { refused: true }) }).standing).toBe("refused");
    expect(outcome({ reading: null }).standing).toBe("unread");
  });
});

let id = 0;
const judged = (more: Partial<Given> & { questionId?: string; repetition?: number; platform?: Judged["platform"]; basis?: Judged["basis"]; rivals?: string[]; verdicts?: Judged["verdicts"]; titles?: Judged["titles"] } = {}): Judged => ({ questionId: more.questionId ?? `q${id++}`, position: 1, basket: more.basket ?? "buying", platform: more.platform ?? "chatgpt", repetition: more.repetition ?? 1, basis: more.basis ?? "searched", outcome: outcome(more), rivals: more.rivals ?? [], verdicts: more.verdicts ?? [], titles: more.titles ?? [] });
const absent = { text: "Polecam Serwis Nowak.", reading: reading(["Serwis Nowak"], { treatment: "not_named" as const }) };
const nobody = { text: "Trudno polecić jedną firmę.", reading: reading([], { treatment: "not_named" as const }) };

describe("[W5e] figures counted by hand", () => {
  it("presence leaves out the unread, the refused and the uncertain", () => {
    const rows = [judged(), judged(), judged(absent), judged({ reading: null }), judged({ reading: reading([], { refused: true }) }), judged({ text: "Serwis Kowalski.", reading: reading([]) })];
    expect(figure("buying_presence", rows, "searched")).toEqual({ hits: 2, of: 3 });
    expect(figure("answers_recommended", rows, "searched")).toEqual({ hits: 2, of: 3 });
    expect(figure("answers_first", rows, "searched")).toEqual({ hits: 0, of: 3 });
    expect(figure("buying_presence", rows, "memory")).toEqual({ hits: 0, of: 0 });
    // Who refuses to answer had no occasion to name a source.
    expect(figure("own_cited", rows, "searched")).toEqual({ hits: 0, of: 5 });
  });
  it("[O.6] a search that names no source belongs to the searched, memory stands apart", () => {
    const rows = [judged({ basis: "unnamed" }), judged({ basis: "memory" }), judged({ ...absent, basis: "memory" })];
    expect(figure("buying_presence", rows, "searched")).toEqual({ hits: 1, of: 1 });
    expect(figure("buying_presence", rows, "memory")).toEqual({ hits: 1, of: 2 });
  });
  it("a firm is present in a brand answer only when it is described", () => {
    const brand = { basket: "brand" as const, text: "Serwis Kowalski, Kraków." };
    expect(figure("brand_presence", [judged({ ...brand, reading: reading([]) }), judged({ ...brand, reading: reading([], { treatment: "unknown" }) }), judged()], "searched")).toEqual({ hits: 1, of: 2 });
  });
  it("[F9.2] share of voice counts answers to buying questions, ours next to the competitors", () => {
    const rows = [judged({ rivals: ["Serwis Nowak"] }), judged({ ...absent, rivals: ["Serwis Nowak", "Ekspres Plus"] }), judged(nobody), judged({ basket: "brand" })];
    expect(figure("share_of_voice", rows, "searched")).toEqual({ hits: 1, of: 4 });
    expect(figure("share_of_voice", [judged(nobody)], "searched")).toEqual({ hits: 0, of: 0 });
  });
  it("facts: another firm's price and facts of another firm are not counted", () => {
    const verdicts = [{ verdict: "correct" as const, decided: true }, { verdict: "stale" as const, decided: false }, { verdict: "collision" as const, decided: false }, { verdict: null, decided: false }];
    expect(figure("facts_correct", [judged({ verdicts })], "searched")).toEqual({ hits: 1, of: 2 });
    expect(figure("titles_fresh", [judged({ titles: [true, false, null] })], "searched")).toEqual({ hits: 1, of: 2 });
  });
  it("memory is counted in models that were asked without a search", () => {
    const brand = { basket: "brand" as const, basis: "memory" as const, text: "Serwis Kowalski, Kraków." };
    const rows = [judged({ ...brand, platform: "chatgpt_memory", reading: reading([]) }), judged({ ...brand, platform: "chatgpt_memory", reading: reading([], { treatment: "unknown" }) }), judged({ ...brand, platform: "claude_memory", reading: reading([], { treatment: "unknown" }) }), judged({ ...brand, platform: "gemini", reading: reading([]) })];
    expect(figure("models_remember", rows, "memory")).toEqual({ hits: 1, of: 2 });
  });
  it("[O.2] vacancy: answers that recommend nobody, the emptiest question first; cards are somebody", () => {
    const rows = [judged({ ...nobody, questionId: "a" }), judged({ ...absent, questionId: "a", repetition: 2 }), judged({ ...nobody, questionId: "b" }), judged({ ...absent, questionId: "c" }), judged({ ...nobody, questionId: "d", businesses: [card("Serwis Nowak")] })];
    expect(figure("answers_vacant", rows, "searched")).toEqual({ hits: 2, of: 5 });
    expect(vacancies(rows).map(({ questionId, hits, of }) => [questionId, hits, of])).toEqual([["b", 1, 1], ["a", 1, 2]]);
  });
});

describe("[M.2] a figure and its rows", () => {
  it("every figure is the sum of the answers it opens, and none of them adds more than it is counted from", () => {
    const rows = [judged({ rivals: ["Serwis Nowak"], verdicts: [{ verdict: "correct", decided: false }, { verdict: "stale", decided: false }], titles: [true, false, null] }), judged({ ...absent, rivals: ["Serwis Nowak"] }), judged({ basket: "brand" }), judged({ reading: null }), judged({ basket: "brand", basis: "memory", platform: "claude_memory" })];
    for (const name of FIGURES)
      for (const side of ["searched", "memory"] as const) {
        const parts = partsOf(name, rows, side);
        expect(figure(name, rows, side), name).toEqual({ hits: parts.reduce((sum, { hits }) => sum + hits, 0), of: parts.reduce((sum, { of }) => sum + of, 0) });
        expect(parts.every(({ hits, of }) => hits <= of), name).toBe(true);
      }
    expect(partsOf("facts_correct", rows, "searched")[0]).toMatchObject({ one: rows[0], hits: 1, of: 2 });
  });
});

describe("[O.4] a place among the recommended", () => {
  const cited = { sources: [{ url: "https://kowalski.example/cennik", host: "kowalski.example", cited: true }] };
  const answers = (count: number, citing: number, platforms: Judged["platform"][] = ["chatgpt", "gemini"]) => Array.from({ length: count }, (_, i) => judged({ platform: platforms[i % platforms.length], ...(i < citing && cited) }));
  const isEnough = (rows: Judged[]) => rankBasis(partsOf("answers_first", rows, "searched")).isEnough;
  it("needs 30 answers, 3 that cite the website and 2 platforms", () => {
    expect(isEnough(answers(30, 3))).toBe(true);
    expect(isEnough(answers(29, 3))).toBe(false);
    expect(isEnough(answers(30, 2))).toBe(false);
    expect(isEnough(answers(30, 3, ["chatgpt"]))).toBe(false);
  });
  it("an answer nobody could read, or place, is not one of the thirty", () => {
    expect(isEnough([...answers(29, 3), judged({ reading: null, platform: "gemini" })])).toBe(false);
  });
});

describe("[R.14] noise of the repetitions", () => {
  const three = (questionId: string, hits: boolean[]) => hits.map((hit, i) => judged({ ...(hit ? {} : absent), questionId, repetition: i + 1 }));
  it("is the highest share minus the lowest", () => {
    // 2 of 2, 1 of 2, 1 of 2.
    expect(noiseOf("buying_presence", [...three("a", [true, true, false]), ...three("b", [true, false, true])], "searched")).toEqual({ spread: 0.5, answers: [2, 2, 2] });
    expect(noiseOf("buying_presence", three("a", [true, true, true]), "searched")).toEqual({ spread: 0, answers: [1, 1, 1] });
  });
  it("a question that lacks one repetition is left out, and one that was asked once has no noise", () => {
    expect(noiseOf("buying_presence", [...three("a", [true, true, true]), ...three("b", [false, false, false]).slice(1)], "searched")).toEqual({ spread: 0, answers: [1, 1, 1] });
    expect(noiseOf("buying_presence", [judged({ questionId: "a" })], "searched")).toBeNull();
    expect(isRepeated("buying_presence", three("a", [true, false, true]))).toBe(true);
    expect(isRepeated("buying_presence", three("a", [true, false, true]).slice(1))).toBe(false);
    // An answer nobody can place is not one of the three.
    const unclear = [...three("a", [true, true, true]).slice(1), judged({ text: "Serwis Kowalski.", reading: reading([]), questionId: "a" })];
    expect([isRepeated("buying_presence", unclear), isRepeated("answers_vacant", unclear)]).toEqual([false, true]);
  });
  it("an answer from memory among the repetitions is no change of the searched ones", () => {
    const mixed = [1, 2, 3].map((repetition) => judged({ ...absent, questionId: "b", repetition, basis: repetition === 1 ? "searched" : "memory" }));
    expect(noiseOf("buying_presence", [...three("a", [true, true, true]), ...mixed], "searched")).toEqual({ spread: 0, answers: [1, 1, 1] });
  });
});
