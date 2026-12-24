import { describe, expect, it } from "vitest";
import { cardOf, checkedCard, type Counted, type Criterion } from "./card";
import type { ReadCard } from "./prompt";

const TEXT = "Serwis Kawa z Krakowa naprawia ekspresy od 150 zł brutto.\nNaprawiamy szybko i tanio każdy sprzęt.\nNie naprawiamy ekspresów kapsułkowych ani młynków.";
const GOOD = "Serwis Kawa z Krakowa naprawia ekspresy od 150 zł brutto.";
const BAD = "Naprawiamy szybko i tanio każdy sprzęt.";
const read = (criteria: ReadCard["criteria"] = [], elements: ReadCard["elements"] = []): ReadCard => ({ goal: "Telefon", criteria, elements });
const nothing: Counted = { faq: [], answersBank: null, praise: null, marks: null, prices: null, dates: [], years: [] };
const at = new Date("2026-06-01T10:00:00Z");
const point = (key: Criterion, of: Partial<Counted>) => cardOf(null, { ...nothing, ...of }, [], at).criteria.find((one) => one.key === key)!;

describe("checkedCard", () => {
  it("[W6.G] keeps points whose sentences stand on the page, however they are spaced", () => {
    expect(checkedCard(read([{ key: "standalone", points: 1, good: GOOD.replace("150 zł", "150\u00a0zł"), bad: BAD }]), TEXT)).toMatchObject({ rejected: 0, criteria: expect.arrayContaining([{ key: "standalone", points: 1, good: GOOD.replace("150 zł", "150\u00a0zł"), bad: BAD }]) });
  });
  it("[W6.1] rejects a sentence that is not on the page, and the points that rest on it", () => {
    const found = checkedCard(read([{ key: "units", points: 2, good: "Każda naprawa kosztuje 99 zł brutto.", bad: "" }, { key: "names", points: 0, good: "", bad: "" }]), TEXT);
    expect(found.rejected).toBe(1);
    expect(found.criteria.find(({ key }) => key === "units")).toEqual({ key: "units", points: null, good: null, bad: null });
    // Zero without a sentence is a claim nobody can check.
    expect(found.criteria.find(({ key }) => key === "names")!.points).toBeNull();
  });
  it("[F4.3] accepts that a page lacks something altogether", () => {
    expect(checkedCard(read([{ key: "not_for", points: 0, good: "", bad: "" }]), TEXT).criteria.find(({ key }) => key === "not_for")!.points).toBe(0);
  });
  it("[W6.2] an element without its sentence is not judged", () => {
    expect(checkedCard(read([], [{ key: "process", state: "present", quote: "Wycena trwa zawsze 2 dni." }, { key: "proof", state: "missing", quote: "" }]), TEXT).elements).toEqual([{ key: "process", state: null, quote: null }, { key: "gets", state: null, quote: null }, { key: "proof", state: "missing", quote: null }]);
  });
});

describe("cardOf", () => {
  it("[W6.1] counts what code can count", () => {
    const faq = [{ question: "Ile?", answer: "Od 150 zł." }, { question: "Czy?", answer: "Tak, zawsze." }];
    expect(point("answer_first", { faq }).points).toBe(2);
    expect(point("answer_first", { faq: [...faq, { question: "Jak?", answer: "To zależy od wielu rzeczy." }] })).toMatchObject({ points: 1, good: "Od 150 zł.", bad: "To zależy od wielu rzeczy." });
    expect(point("answer_first", {})).toMatchObject({ points: 0, why: "no_faq" });
    expect(point("customer_questions", { faq })).toMatchObject({ points: null, why: "not_checked" });
    expect(point("customer_questions", { faq, answersBank: true }).points).toBe(2);
    expect(point("no_praise", { praise: [{ word: "kompleksowa", sentence: "Kompleksowa obsługa." }] })).toMatchObject({ points: 1, bad: "Kompleksowa obsługa." });
    expect(point("no_praise", {}).points).toBeNull();
    expect(point("typography", { marks: [{ kind: "dash", count: 4, examples: ["a — b"] }] })).toMatchObject({ points: 0, bad: "a — b" });
    expect(point("one_truth", { prices: { agree: 2, unsure: 0, differs: "150 i 180" } })).toMatchObject({ points: 0, bad: "150 i 180" });
    expect(point("one_truth", { prices: { agree: 0, unsure: 0, differs: null } }).points).toBeNull();
    expect(point("dates", { dates: ["2026-03-01"] }).points).toBe(2);
    expect(point("dates", { dates: ["2024-03-01"] }).points).toBe(1);
    expect(point("dates", { years: [{ year: 2026, sentence: "Cennik 2026" }] })).toMatchObject({ points: 2, good: "Cennik 2026" });
    expect(point("dates", {}).points).toBe(0);
  });
  it("shows what an unjudged criterion could still bring, not a share of the judged ones", () => {
    const card = cardOf(checkedCard(read([{ key: "standalone", points: 2, good: GOOD, bad: "" }]), TEXT), { ...nothing, praise: [], marks: [], dates: ["2026-05-01"] }, [], at);
    // Four with 2 points, two at 0 for want of a FAQ, six without points.
    expect(card).toMatchObject({ points: 8, judged: 6, atLeast: 33, atMost: 83 });
  });
  it("lets a person correct what the model proposed, and nothing that was counted", () => {
    const by = { by: "u", at: at.toISOString() };
    const { criteria } = cardOf(checkedCard(read([{ key: "standalone", points: 1, good: GOOD, bad: BAD }]), TEXT), nothing, [{ criterion: "standalone", points: 0, ...by }, { criterion: "standalone", points: 2, ...by }, { criterion: "dates", points: 2, ...by }], at);
    expect(criteria.find(({ key }) => key === "standalone")).toMatchObject({ points: 2, corrected: true });
    expect(criteria.find(({ key }) => key === "dates")!.points).toBe(0);
  });
});

it("says nothing is missing from a page of which the model saw only a part", () => {
  const read = { goal: "", criteria: [{ key: "not_for" as const, points: 0 as const, good: "", bad: "" }], elements: [{ key: "proof" as const, state: "missing" as const, quote: "" }] };
  const found = checkedCard(read, "Tekst strony.", true);
  expect(found.criteria.find(({ key }) => key === "not_for")).toMatchObject({ points: null, cut: true });
  expect(found.elements.find(({ key }) => key === "proof")!.state).toBeNull();
});
