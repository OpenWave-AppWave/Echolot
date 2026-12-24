import { expect, it } from "vitest";
import { type Horizon, HORIZONS, horizonsOf, ONGOING } from "./horizons";
import { MATTERS } from "./matters";
import type { Queued } from "./queue";
import type { StagePoints } from "./rubric";

const stages = (...points: (0 | 1 | 2 | 3)[]): StagePoints[] => points.map((one, i) => ({ stage: (i + 1) as 1, points: one, verdict: "partial", decided: [], missing: [], unread: [] }));
const task = (matter: string, more: Partial<Queued> = {}): Queued => ({ matter, place: "", stage: 3, strength: "medium", impact: 2, effort: "m", isGuess: false, reasons: [], ...more });
const plan = (tasks: Queued[], points = stages(2, 1, 2, 2, 2)) => {
  const all = horizonsOf(tasks, { stages: points, citedOn: 0 });
  return Object.fromEntries(HORIZONS.map((one) => [one, all[one].map(({ task: { matter }, waits }) => (waits ? `${matter} waits` : matter))])) as Record<Horizon, string[]>;
};

it("[W8c] a quick win takes up to 2 weeks, what has to be won again and again never ends, the rest takes up to 6 weeks", () => {
  expect(plan([task("title", { effort: "s" }), task("reviews", { impact: 3, effort: "l", stage: 2 }), task("card"), task("server_html", { impact: 3, effort: "l" }), task("robots", { impact: 1, effort: "s" }), task("llms", { effort: "s", strength: "cheap" })])).toEqual({ quick: ["title"], foundation: ["server_html", "card", "robots", "llms"], ongoing: ["reviews"] });
});

it("[W8c] a task that waits for the funnel to open is no quick win, and says that it waits", () => {
  const late = [task("data_broken", { stage: 4, impact: 3, effort: "s" }), task("noindex", { impact: 3, effort: "s" })];
  expect(plan(late, stages(2, 2, 0, 1, 1))).toEqual({ quick: ["noindex"], foundation: ["data_broken waits"], ongoing: [] });
  expect(plan(late)).toEqual({ quick: ["data_broken", "noindex"], foundation: [], ongoing: [] });
});

it("[W8c] an empty queue has three empty horizons", () => expect(plan([])).toEqual({ quick: [], foundation: [], ongoing: [] }));

it("work that never ends is named as the tasks name it", () => {
  const matters = Object.values(MATTERS).map(({ matter }) => matter);
  for (const one of ONGOING) expect(matters).toContain(one);
});
