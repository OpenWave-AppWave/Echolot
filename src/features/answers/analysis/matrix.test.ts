import { expect, it } from "vitest";
import type { Platform } from "@/platform/db/answer-kinds";
import type { Basket } from "@/platform/db/question-kinds";
import type { AnswerNow } from "./judged";
import { gapsOf, markOf, matrixOf, neverIn } from "./matrix";
import type { Analysis } from "./page";

type Given = { q: number; on?: Platform; hit?: boolean; standing?: string; basis?: string; basket?: Basket; rivals?: string[] };
const answer = ({ q, on = "chatgpt", hit = false, standing = "absent", basis = "searched", basket = "buying", rivals = [] }: Given) =>
  ({ questionId: `q${q}`, position: q, question: `Question ${q}?`, basket, platform: on, basis, rivals, outcome: { standing: hit ? "ours" : standing, recommended: hit, described: hit } }) as unknown as AnswerNow;
const missing = (q: number) => ({ id: `q${q}`, position: q, text: `Question ${q}?`, basket: "buying", repetition: 3, reason: null });
const data = (given: Given[], gaps: ReturnType<typeof missing>[] = []) => {
  const platforms = (["chatgpt", "gemini", "claude", "chatgpt_memory"] as const).map((platform) => ({ platform, missing: platform === "gemini" ? gaps : [], none: [], plan: { state: platform === "claude" ? "not_asked" : "ready" } }));
  return { measured: { platforms }, report: { answers: given.map(answer), rivals: [{ id: "a", name: "Serwis Nowak", host: null }, { id: "b", name: "Serwis Wrona", host: null }] } } as unknown as Pick<Analysis, "measured" | "report">;
};

it("[W5b] the best question goes first, one without a result last, and both ways of adding up give the same total", () => {
  const { rows, columns } = matrixOf(data([{ q: 1 }, { q: 1 }, { q: 2, hit: true }, { q: 2, on: "gemini" }, { q: 3, hit: true }, { q: 4, standing: "unread" }, { q: 5, basket: "brand", hit: true }]), ["buying"]);
  expect(rows.map(({ position, hits, of }) => [position, hits, of])).toEqual([[3, 1, 1], [2, 1, 2], [1, 0, 2], [4, 0, 0]]);
  expect(columns.map(({ platform, isAsked, hits, of }) => [platform, isAsked, hits, of])).toEqual([["chatgpt", true, 2, 4], ["gemini", true, 0, 1], ["claude", false, 0, 0]]);
  expect(rows[0].cells[2]).toBeNull();
});

it("[U.4] only a competitor that is recommended stands in for the firm, and only where the firm never is", () => {
  const { rows } = matrixOf(data([{ q: 1, rivals: ["a"] }, { q: 1, rivals: ["b"] }, { q: 1, rivals: ["b"] }, { q: 1, standing: "uncertain", rivals: ["a"] }, { q: 1, basis: "memory", rivals: ["a"] }, { q: 2, hit: true, rivals: ["a"] }, { q: 3 }]), ["buying"]);
  expect(rows.map(({ position, rival }) => [position, rival])).toEqual([[2, null], [1, { name: "Serwis Wrona", hits: 2 }], [3, null]]);
});

it("[U.1] a question is said never to recommend the firm only after answers of two assistants", () => {
  const { rows } = matrixOf(data([{ q: 1, hit: true }, { q: 1, on: "gemini" }, { q: 2 }, { q: 2, on: "gemini" }, { q: 3 }, { q: 4 }, { q: 4 }, { q: 5 }, { q: 5, on: "gemini", standing: "unread" }]), ["buying"]);
  expect(neverIn(rows)).toEqual({ count: 1, of: 2 });
  expect(neverIn(rows.filter(({ position }) => position > 2))).toEqual({ count: 0, of: 0 });
});

it("what never came, was not read or was said without a search is a gap, not a miss", () => {
  const given = data([{ q: 1, on: "gemini", hit: true }, { q: 1, on: "gemini", standing: "unread" }, { q: 1, on: "gemini", basis: "memory" }], [missing(1), missing(2)]);
  const { rows } = matrixOf(given, ["buying"]);
  expect(rows.map(({ position, cells }) => [position, cells[1]!.of, gapsOf(cells[1]!)])).toEqual([[1, 1, 3], [2, 0, 1]]);
  expect(given.report.answers.map((one) => markOf(one, given.measured))).toEqual(["hit", "gap", "gap"]);
});

it("the models that only remember have a table of their own", () => {
  const { rows, columns } = matrixOf(data([{ q: 1, on: "chatgpt_memory", basis: "memory", basket: "brand", hit: true }, { q: 1, basket: "brand" }]), ["brand"], true);
  expect(columns.map(({ platform }) => platform)).toEqual(["chatgpt_memory"]);
  expect(rows.map(({ hits, of }) => [hits, of])).toEqual([[1, 1]]);
});
