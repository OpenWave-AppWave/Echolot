import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import type { AnswerNow } from "../analysis/judged";
import type { Claim } from "../analysis/page";
import type { Shown } from "./analysis";
import { claimAt, Claims, partsOfClaims, SAID, saidPath } from "./claims";

vi.mock("@/platform/db/client", () => ({ withoutQueryValues: (work: Promise<unknown>) => work }));
vi.mock("../analysis/page", () => ({ analysisOf: async () => null }));
vi.mock("./corrections", () => ({ Decide: () => null }));

const about = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
const claim = (i: number, more: Partial<Claim> = {}): Claim => ({ id: `${i}`, type: "price", quote: `cost ${i}`, value: `value-${i}.`, priceOf: "firm", verdict: i % 2 ? "stale" : "invented", unchecked: null, known: null, decided: null, in: [{ answerId: `${i}`, key: "k" }], platforms: ["chatgpt"], ...more });
/** The answers that hold these claims, one statement each, to different questions and of two assistants. */
const answersOf = (claims: Claim[]) => claims.map(({ in: [{ answerId, key }] }) => ({ id: answerId, questionId: answerId, platform: Number(answerId) % 2 ? "chatgpt" : "gemini", isUs: null, outcome: { standing: "ours", matches: [] }, statements: [{ key }] })) as unknown as AnswerNow[];
/** What the list shows at an address. */
function shown(claims: Claim[], search: Shown["search"], { answers = answersOf(claims), phase = null }: { answers?: AnswerNow[]; phase?: Shown["phase"] } = {}) {
  const props = { data: { claims, report: { answers } }, id: "one", search, phase, language: "pl", timeZone: "Europe/Warsaw", t: createTranslator(about), format: createFormatter(about), under: "what to know", next: "the next step" } as unknown as Shown;
  const html = renderToStaticMarkup(createElement(NextIntlClientProvider, about as unknown as ComponentProps<typeof NextIntlClientProvider>, createElement(Claims, props)));
  return { values: [...html.matchAll(/>(value-\d+)\.</g)].map(([, value]) => value), pages: [...(html.match(/<nav aria-label="Pages of the list".*?<\/nav>/)?.[0] ?? "").matchAll(/href="([^"]+)"/g)].map(([, href]) => href.replaceAll("&amp;", "&")), counts: [...html.matchAll(/tabular-nums">(\d+)<\/span>/g)].map(([, count]) => Number(count)), html };
}

it("every wrong statement that nobody judged is on the first tab, once, and a page past the end shows the last", async () => {
  const claims = [...Array.from({ length: 47 }, (_, i) => claim(i)), claim(47, { verdict: "correct" }), claim(48, { decided: { by: "Ola", at: new Date() } }), claim(49, { verdict: null, unchecked: "no_listing" })];
  const [first, second] = [shown(claims, {}), shown(claims, { claims: "2", show: "3" })];
  expect([first.values.length, second.values.length]).toEqual([25, 22]);
  expect(new Set([...first.values, ...second.values]).size).toBe(47);
  expect(first.counts).toEqual([47, 1, 1, 50]);
  expect(first.pages).toEqual(["/sites/one/ai/said?claims=2"]);
  // The names below keep how many of them were asked for.
  expect(second.pages).toEqual(["/sites/one/ai/said?show=3"]);
  expect(shown(claims, { claims: "9" }).values).toEqual(second.values);
  for (const wrong of ["0", "-1", "x", ["1", "2"]]) expect(shown(claims, { claims: wrong, verdict: "x", claim: "x" }).values).toEqual(first.values);
  expect(shown(claims, { verdict: "correct" }).values).toEqual(["value-47"]);
  expect(shown(claims, { verdict: "open" }).values).toEqual(["value-49"]);
  // Not compared is not "none".
  expect(shown(claims, { verdict: "open" }).html).not.toContain(en.analysis.claim.oursNone);
  expect(shown(claims, { verdict: "all", claims: "2" }).pages).toEqual(["/sites/one/ai/said?verdict=all"]);
  expect(saidPath("one", { claims: 2, show: 4 })).toBe("/sites/one/ai/said?claims=2&show=4");
});

it("with nothing to decide all statements are shown, and an empty tab says so", () => {
  const claims = [claim(1, { verdict: "correct" })];
  expect(shown(claims, {}).values).toEqual(["value-1"]);
  // Nothing waits, and that is said at once.
  for (const search of [{}, { verdict: "decide" }]) expect(shown(claims, search).html).toContain(en.changes.nothingOpen);
  expect(shown(claims, { verdict: "all" }).html).not.toContain(en.changes.nothingOpen);
  expect(shown(claims, { verdict: "open" }).html).toContain(en.analysis.claim.empty);
  expect(shown([], {}).html).toContain(en.analysis.noClaims);
});

it("every statement is in one part of the bar, so that the parts add up to all of them", () => {
  const verdicts = ["correct", "correct", "stale", "invented", "incomplete", "collision", null] as const;
  const claims = verdicts.map((verdict, i) => claim(i, { verdict, decided: i === 3 ? { by: "Ola", at: new Date() } : null }));
  const parts = partsOfClaims(claims);
  // One that a person judged is still wrong.
  expect(parts).toEqual({ right: 2, wrong: 2, part: 1, other: 1, open: 1 });
  const { html, counts } = shown(claims, { verdict: "all" });
  expect(Object.values(parts).reduce((sum, count) => sum + count, 0)).toBe(counts.at(-1));
  expect(html).toContain("2 of 7 different statements of the assistants match the facts.");
  expect(html).toContain("Correct: 2. Wrong: 2. Incomplete: 1. Of another firm: 1. Nothing to compare with: 1.");
  // The sentence, what a person has to know, the bar, the list, and only then what comes next.
  const at = ['data-testid="conclusion"', "what to know", 'data-testid="fact-bar"', 'data-testid="claims"', "the next step"].map((mark) => html.indexOf(mark));
  expect(at).toEqual([...at].sort((a, b) => a - b));
  expect(at[0]).toBeGreaterThan(-1);
});

it("the sentence never denies more than was compared, and says nothing of the firm from an answer that may speak of another one", () => {
  const says = (claims: Claim[], more = {}) => shown(claims, { verdict: "all" }, more).html;
  const none = says([claim(1), claim(2), claim(3, { verdict: null })]);
  expect(none).toContain("None of the 2 statements compared with the facts matches them.");
  // One question or one assistant denies nothing, and the bar does not say it in colour either.
  for (const same of [{ questionId: "q" }, { platform: "chatgpt" }]) {
    const pair = [claim(1), claim(2)];
    const few = says(pair, { answers: answersOf(pair).map((one) => ({ ...one, ...same })) });
    expect(few).toContain("2 statements compared with the facts: too few for a conclusion.");
    expect(few).not.toContain('data-testid="fact-bar"');
  }
  expect(says([claim(1)])).toContain("1 statement compared with the facts: too few for a conclusion.");
  expect(says([claim(1, { verdict: null })])).toContain(en.analysis.claim.unknown);
  const claims = [claim(1)];
  const unsure = says(claims, { answers: answersOf(claims).map((one) => ({ ...one, outcome: { ...one.outcome, standing: "uncertain" } })) });
  expect(unsure).toContain(en.analysis.claim.unclear);
  expect(unsure).not.toContain('data-testid="fact-bar"');
  for (const html of [says([], { phase: "running" }), says(claims, { phase: "running" })]) {
    expect(html).toContain(en.score.conclusion.running);
    expect(html).not.toContain(en.analysis.noClaims);
    expect(html).not.toContain('data-testid="fact-bar"');
  }
});

it("the address of a claim stands when it is judged, and one of another reading opens nothing", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const answers = [{ id, statements: [{ key: "a" }, { key: "b" }] }] as unknown as AnswerNow[];
  const claims = [claim(1, { in: [{ answerId: id, key: "b" }], decided: { by: "Ola", at: new Date() } })];
  expect(SAID.parse({ claim: `${id}.1` }).claim).toBe(`${id}.1`);
  expect(claimAt(`${id}.1`, claims, answers)).toBe(claims[0]);
  for (const other of [`${id}.0`, `${id}.7`, "00000000-0000-4000-8000-000000000002.1"]) expect(claimAt(other, claims, answers)).toBeUndefined();
});
