import { NextIntlClientProvider } from "next-intl";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import en from "../../../../messages/en.json";
import pl from "../../../../messages/pl.json";
import type { Analysis } from "../analysis/page";
import { AnswerFunnel, answerSteps, isBroad, lostAt } from "./answer-funnel";

type Figures = Analysis["figures"];
type Searched = Figures[number]["searched"];
const rank = (of: number): Searched => ({ state: "rank", fraction: { hits: 1, of }, cited: 0, platforms: 1 });
const known = (hits: number, of: number): Searched => ({ state: "known", fraction: { hits, of }, noise: null, decided: 0, unclear: 0 });
/** `counts`: buying answers, and of them those that name, recommend and put the firm first. Without the last one there are too few answers for a place. */
const figures = (...[of, named, recommended, first]: number[]): Figures =>
  ([["buying_presence", known(named, of)], ["answers_recommended", known(recommended, of)], ["answers_first", first === undefined ? rank(of) : known(first, of)]] as const).map(([name, searched]) => ({ name, searched, memory: { state: "none" } }));
const words = (steps: ReturnType<typeof answerSteps>) => steps?.map(({ word }) => word);

describe("the steps from an answer to a recommendation", () => {
  it("are four counts of the same answers, and three when there are too few for a place", () => {
    expect(answerSteps(figures(47, 29, 21, 9), true)).toEqual([
      { key: "answers", count: 47, word: null },
      { key: "named", count: 29, word: "good" },
      { key: "recommended", count: 21, word: "good" },
      { key: "first", count: 9, word: "bad" },
    ]);
    expect(answerSteps(figures(6, 4, 2), true)?.map(({ key }) => key)).toEqual(["answers", "named", "recommended"]);
  });
  it("say good from half of the step before, bad under half, and nothing after a step of none", () => {
    expect(words(answerSteps(figures(40, 20, 10, 5), true))).toEqual([null, "good", "good", "good"]);
    expect(words(answerSteps(figures(40, 19, 9, 4), true))).toEqual([null, "bad", "bad", "bad"]);
    expect(words(answerSteps(figures(40, 20, 0, 0), true))).toEqual([null, "good", "bad", null]);
    expect(words(answerSteps(figures(40, 0, 0, 0), true))).toEqual([null, "bad", null, null]);
  });
  it("are not drawn from different answers, from a step greater than the one before, or without answers", () => {
    const other = figures(47, 29, 21, 9);
    other[1].searched = known(21, 46);
    expect(answerSteps(other, true)).toBeNull();
    expect(answerSteps(figures(47, 20, 21, 9), true)).toBeNull();
    expect(answerSteps(figures(0, 0, 0, 0), true)).toBeNull();
    expect(answerSteps([], true)).toBeNull();
    const few = figures(6, 3, 2, 1);
    few[1].searched = { state: "few" };
    expect(answerSteps(few, true)).toBeNull();
  });
  it("deny nothing from one question or one assistant, whichever step has none", () => {
    for (const counts of [[6, 0, 0, 0], [6, 4, 0, 0], [6, 4, 2, 0]]) {
      expect(answerSteps(figures(...counts), false)).toBeNull();
      expect(answerSteps(figures(...counts), true)).not.toBeNull();
    }
    const [one, two] = [{ questionId: "1", platform: "chatgpt" }, { questionId: "2", platform: "gemini" }] as const;
    expect(isBroad([one, two])).toBe(true);
    expect(isBroad([one, { ...two, platform: "chatgpt" }])).toBe(false);
    expect(isBroad([one, { ...two, questionId: "1" }])).toBe(false);
  });
});

it.each([
  [[47, 29, 21, 9], "named", 18],
  [[47, 45, 20, 9], "recommended", 25],
  [[47, 45, 40, 9], "first", 31],
  [[30, 20, 10, 0], "named", 10],
  [[30, 25, 15, 5], "recommended", 10],
  [[9, 9, 9, 9], null, 0],
] as const)("the most is lost by count, at the first of equal steps: %j", (counts, key, count) => expect(lostAt(answerSteps(figures(...counts), true)!)).toEqual(key && { key, count }));

describe("the drawn way", () => {
  const answers = (["chatgpt", "gemini"] as const).flatMap((platform) => ["1", "2"].map((questionId) => ({ questionId, platform, basket: "buying", basis: "searched", outcome: { standing: "ours" } }))) as unknown as Analysis["report"]["answers"];
  const shown = (locale: "en" | "pl", ...counts: number[]) => renderToStaticMarkup(createElement(NextIntlClientProvider, { locale, messages: locale === "en" ? en : pl, timeZone: "Europe/Warsaw" } as unknown as Parameters<typeof NextIntlClientProvider>[0], createElement(AnswerFunnel, { figures: figures(...counts), answers })));
  it("speaks of answers in both languages, never of leads, and paints the order and not a verdict", () => {
    for (const [locale, said] of [["en", ["62% of the answers", "72% of the previous step", "most lost", "Most are lost at the start: 18 answers do not mention the firm."]], ["pl", ["62% odpowiedzi", "72% z poprzedniego kroku", "odpada większość", "Najwięcej odpada na początku: 18 odpowiedzi nie wymienia firmy."]]] as const) {
      const page = shown(locale, 47, 29, 21, 9);
      for (const one of said) expect(page.replace(/\u00a0/g, " ").replace(/&quot;/g, '"')).toContain(one);
      expect(page).not.toMatch(/lead(?!ing)/i);
      expect(page).not.toMatch(/(?:bg|fill)-(?:success|destructive|warning)(?!-bg)/);
      // Only the step that loses most of the one before has a mark.
      expect(page.match(/data-variant="danger"/g)).toHaveLength(1);
      expect(page.match(/bg-stage-\d/g)).toEqual(["bg-stage-1", "bg-stage-3", "bg-stage-4", "bg-stage-6"]);
    }
  });
  it("says that none of the answers names the firm, and why nothing is drawn", () => {
    expect(shown("en", 47, 0, 0, 0)).toContain("None of the 47 buying answers read names the firm.");
    expect(shown("en", 47, 0, 0, 0)).toContain(en.overview.funnel.gone);
    const none = shown("en", 47, 20, 21, 9);
    expect(none).toContain(en.overview.funnel.few);
    expect(none).not.toContain("<ol");
  });
});
