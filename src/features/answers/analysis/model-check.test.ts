import { expect, it, vi } from "vitest";
import { loose, numbersIn, sentencesOf } from "@/lib/text";
import { checked, confirmed, isOpen } from "./checked";
import { LABELLED, type Labelled, LISTING, REGISTER } from "./labelled";
import { agreement, isSlim, JOBS } from "./model-check";
import type { ReadByModel } from "./prompt";
import { MOST_ROWS, rowsFor } from "./rows";

vi.mock("@/platform/db/client", () => ({ db: {} }));

const sentence = (text: string, part: string) => sentencesOf(text).find((one) => one.includes(part)) ?? text;
/** What a model gives that reads as the person did. */
const perfect = ({ text, refused, recommended, treatment, statements }: Labelled): ReadByModel => ({
  refused: !!refused,
  recommended: recommended.map((name) => ({ name, quote: name })),
  our_firm: { treatment, quote: treatment === "not_named" ? "" : sentence(text, "Kowalsk") },
  statements: statements.map(({ has, verdict }) => {
    const quote = sentence(text, has);
    const type = quote.includes("ocenę") ? "rating" : quote.includes("opinii") ? "reviews" : quote.includes("rynku od") || quote.includes("od 2011") || quote.includes("1998") ? "timeline" : quote.includes("ulicy") ? "address" : quote.includes("gwarancji") || quote.includes("zatrudnia") ? "number" : "price";
    const register = rowsFor(text, REGISTER).findIndex((row) => row.type === type && (type !== "price" || quote.toLowerCase().includes(row.subject!.slice(0, 6).toLowerCase()))) + 1 || null;
    return { type, quote, value: has, price_of: type !== "price" ? null : verdict ? "firm" : "market", register, verdict: verdict ?? "correct" };
  }),
});
/** As a run reads: with the rows chosen for the answer, and what they leave open against all of them. */
const scoreOf = (label: Labelled, read: ReadByModel) => {
  const first = checked(read, label.text, rowsFor(label.text, REGISTER), LISTING, REGISTER);
  const open = first.statements.filter(isOpen).map(({ quote }, i) => {
    const said = read.statements.find((one) => one.quote === quote)!;
    const row = REGISTER.findIndex(({ type, subject }) => type === said.type && (type !== "price" || quote.toLowerCase().includes(subject!.slice(0, 6).toLowerCase()))) + 1;
    return { number: i + 1, register: said.verdict === "invented" ? null : row, verdict: said.verdict as "stale" };
  });
  return agreement(label, confirmed(first, { statements: open }, REGISTER));
};

it("[L.3] the labels stand in their answers, and a model that reads like the person agrees on all of them", () => {
  expect(LABELLED).toHaveLength(33);
  for (const label of LABELLED) {
    for (const name of label.recommended) expect(loose(label.text)).toContain(loose(name));
    const score = scoreOf(label, perfect(label));
    for (const job of JOBS) expect([label.text, job, score[job].agreed]).toEqual([label.text, job, score[job].of]);
    // Every figure an answer gives is labelled, so that another one counts as a mistake.
    if (!/Polecam trzy|\]\(/.test(label.text)) expect(label.statements.some(({ has }) => numbersIn(has).length)).toBe(numbersIn(label.text).length > 0);
  }
});

it("[L.3] another order, a figure nobody saw, a wrong verdict and an answer that cannot be read count against the model", () => {
  const [ranked, priced] = [LABELLED[0], LABELLED[20]];
  const read = perfect(ranked);
  expect(scoreOf(ranked, { ...read, recommended: read.recommended.toReversed() }).recommended).toEqual({ agreed: 0, of: 1 });
  const price = perfect(priced);
  expect(scoreOf(priced, { ...price, statements: price.statements.map((one) => ({ ...one, verdict: "incomplete" })) }).facts).toEqual({ agreed: 0, of: 1 });
  expect(scoreOf(priced, { ...price, statements: [] }).facts).toEqual({ agreed: 0, of: 1 });
  const market = LABELLED.at(-3)!;
  expect(scoreOf({ ...market, statements: [] }, perfect(market)).facts).toEqual({ agreed: 0, of: 1 });
  expect(agreement(ranked, null)).toMatchObject({ recommended: { agreed: 0 }, firm: { agreed: 0 }, refusal: { agreed: 0 } });
});

it("[L.3] the labels go the way a run goes: only part of the register, some without the firm, and some asked about again", () => {
  expect(REGISTER.length).toBeGreaterThan(MOST_ROWS);
  for (const { text } of LABELLED) expect(rowsFor(text, REGISTER).length).toBeLessThanOrEqual(MOST_ROWS);
  // Those that name the firm, its other name or its address are read in full.
  expect(LABELLED.filter(isSlim)).toEqual(LABELLED.filter(({ text }) => !/kowalski/i.test(text)));
  expect(LABELLED.filter(isSlim)).toHaveLength(10);
  const asked = LABELLED.filter((label) => !isSlim(label) && checked(perfect(label), label.text, rowsFor(label.text, REGISTER), LISTING, REGISTER).statements.some(isOpen));
  expect(asked.map(({ statements }) => statements[0].has)).toEqual(["180", "90", "2005", "45"]);
});
