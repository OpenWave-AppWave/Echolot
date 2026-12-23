// Synced from design-system/ by design-system/sync.mjs. Do not edit here: change the design system and sync.
import { expect, it } from "vitest";
import { flowEnds, flowLines, type FlowPlaces, type Point, travel } from "./flow-lines";

const step = (top: number) => ({ box: { left: 410, right: 430, top, bottom: top + 20 }, y: top + 10 });
const places: FlowPlaces = {
  wide: true,
  card: { left: 400, right: 700, top: 0, bottom: 300 },
  sources: [{ id: "a", right: 320, y: 10 }, { id: "b", right: 320, y: 70 }],
  steps: [step(0), step(200)],
  results: [{ id: "x", left: 780, y: 10 }, { id: "y", left: 780, y: 110 }],
};
const all = ({ sources, results, steps }: ReturnType<typeof flowLines>) => [...Object.values(sources), ...Object.values(results), ...steps];
const straight = (points: Point[]) => points.slice(1).every(([x, y], i) => (x === points[i][0]) !== (y === points[i][1]));

it("a source's line runs through the shared upright into step 1, and out of the last step to each result", () => {
  const lines = flowLines(places);
  expect(lines.sources.a).toEqual([[324, 10], [360, 10], [400, 10]]);
  expect(lines.sources.b).toEqual([[324, 70], [360, 70], [360, 10], [400, 10]]);
  expect(lines.results.y).toEqual([[700, 210], [740, 210], [740, 110], [784, 110]]);
  expect(lines.steps).toEqual([[[420, 23], [420, 198]]]);
});

it("every piece of every line is upright or level, wide and narrow", () => {
  for (const wide of [true, false]) expect(all(flowLines({ ...places, wide })).every(straight)).toBe(true);
});

it("a line never makes a step smaller than 16 px: it meets the card level with a row that near", () => {
  const moved = (y: number) => flowLines({ ...places, sources: [{ id: "a", right: 320, y }] }).sources.a;
  expect(moved(25)).toEqual([[324, 25], [360, 25], [400, 25]]);
  expect(moved(26)).toEqual([[324, 26], [360, 26], [360, 10], [400, 10]]);
});

it("narrow: one line down the left edge, in at step 1 and out at the last step", () => {
  const lines = flowLines({ ...places, wide: false, card: { left: 24, right: 380, top: 200, bottom: 480 }, steps: [step(210), step(440)], results: [{ id: "x", left: 24, y: 560 }] });
  expect(lines.sources.b).toEqual([[6, 70], [6, 220], [24, 220]]);
  expect(lines.results.x).toEqual([[24, 450], [6, 450], [6, 560], [28, 560]]);
});

it("no steps, no lines", () => {
  expect(all(flowLines({ ...places, steps: [] }))).toEqual([]);
});

it("the square starts and ends with the line and keeps an even pace on each piece", () => {
  expect(travel([[0, 0], [30, 0], [30, 70]])).toEqual([
    { transform: "translate(0px, 0px)", offset: 0 },
    { transform: "translate(30px, 0px)", offset: 0.3 },
    { transform: "translate(30px, 70px)", offset: 1 },
  ]);
});

it("a source leads to the results it feeds, a result to its sources, a step to neither", () => {
  const sources = [{ id: "a", feeds: ["x", "y"] }, { id: "b", feeds: ["x"] }];
  expect(flowEnds("a", sources)).toEqual(["x", "y"]);
  expect(flowEnds("x", sources)).toEqual(["a", "b"]);
  expect(flowEnds("collect", sources)).toEqual([]);
});
