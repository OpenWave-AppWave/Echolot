import { expect, it } from "vitest";
import { groupsOf } from "./groups";
import type { TaskRow } from "./read";

const task = (matter: string, place: string, more: Partial<TaskRow> = {}) => ({ id: `${matter} ${place}`, matter, place, isGuess: false, effort: "s", topicId: null, reasons: [], stage: 3, ...more }) as unknown as TaskRow;
const pages = (matter: string, count: number) => Array.from({ length: count }, (_, i) => task(matter, `/${i}`));

it("keeps the order of the queue: a group stands where its first task stands", () => {
  const tasks = [task("title", "/a"), task("noindex", "/b"), task("title", "/c"), task("canonical", "/d"), task("noindex", "/e")];
  const groups = groupsOf(tasks, (one) => tasks.indexOf(one) + 4);
  expect(groups.map(({ matter, tasks, queue }) => [matter, tasks.map(({ place }) => place), queue])).toEqual([["title", ["/a", "/c"], [4, 6]], ["noindex", ["/b", "/e"], [5, 8]], ["canonical", ["/d"], [7, 7]]]);
  expect(groupsOf(tasks)[0].queue).toBeNull();
});

it("holds something to check apart from something to do", () => {
  const groups = groupsOf([task("title", "/a", { isGuess: true }), task("title", "/b"), task("title", "/c", { isGuess: true })]);
  expect(groups.map(({ isGuess, tasks }) => [isGuess, tasks.length])).toEqual([[true, 2], [false, 1]]);
  expect(new Set(groups.map(({ key }) => key)).size).toBe(2);
});

it("counts pages, questions and services by their name, and anything else or mixed as tasks", () => {
  const unit = (...tasks: TaskRow[]) => groupsOf(tasks)[0].unit;
  expect(unit(task("title", "/a"), task("title", "https://www.example.com/b"))).toBe("pages");
  expect(unit(task("answer_question", "Ile kosztuje?", { topicId: "one" }))).toBe("topics");
  // A question that left the bank is still a question.
  expect(unit(task("answer_question", "Ile kosztuje?", { reasons: [{ code: "question_unanswered" }] as TaskRow["reasons"] }))).toBe("topics");
  expect(unit(task("price_truth", "Naprawa"))).toBe("services");
  expect(unit(task("noindex", ""))).toBe("mixed");
  expect(unit(task("noindex", ""), task("noindex", "/a"))).toBe("mixed");
});

it("gives the least and the most effort of its tasks", () => {
  const effort = (...all: TaskRow["effort"][]) => groupsOf(all.map((one, i) => task("server_html", `/${i}`, { effort: one })))[0].effort;
  expect(effort("m", "l", "s")).toEqual(["s", "l"]);
  expect(effort("m")).toEqual(["m", "m"]);
});

it("makes 40 pages with one fault one group, and loses or repeats no task", () => {
  const tasks = [...pages("title", 40), ...pages("noindex", 1), ...pages("title", 40).map((one) => ({ ...one, id: `${one.id}?`, isGuess: true }))];
  const groups = groupsOf(tasks);
  expect(groups.map(({ tasks }) => tasks.length)).toEqual([40, 1, 40]);
  expect(groups.flatMap(({ tasks }) => tasks).toSorted((a, b) => (a.id < b.id ? -1 : 1))).toEqual(tasks.toSorted((a, b) => (a.id < b.id ? -1 : 1)));
  expect(groupsOf([])).toEqual([]);
});
