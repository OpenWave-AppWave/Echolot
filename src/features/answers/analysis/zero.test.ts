import { expect, it } from "vitest";
import type { Row } from "./versions";
import { inForce } from "./zero";

const rows = (runId: string, model: string, day: number, count: number, { failed = 0, slim = false } = {}) =>
  Array.from({ length: count }, (_, i) => ({ id: `${runId} ${i}`, answerId: `${i}`, runId, model, promptVersion: 1, slim, problem: i < failed ? "wrong_shape" : null, readAt: new Date(2026, 11, day) }) as Row);
const own = rows("zero", "old", 1, 10);
const modelOf = (...more: Row[][]) => inForce([own, ...more].flat(), 10, "zero", new Set(["one", "two"]))?.[0].model ?? null;

it("[L.2] point zero moves to the newest version that a person had read all of it, and to nothing else", () => {
  expect(modelOf()).toBeNull();
  expect(modelOf(rows("one", "new", 2, 9))).toBeNull();
  expect(modelOf(rows("one", "new", 2, 10, { failed: 2 }))).toBeNull();
  expect(modelOf(rows("one", "new", 2, 10, { failed: 1 }))).toBe("new");
  // An analysis read them against the website of its own day.
  expect(modelOf(rows("analysis", "new", 2, 10))).toBeNull();
  expect(modelOf(rows("one", "new", 2, 9), rows("analysis", "new", 3, 10))).toBeNull();
  // Without a register every day is the same, but nobody asked for a new reading yet.
  expect(modelOf(rows("analysis", "new", 2, 10, { slim: true }))).toBeNull();
  expect(modelOf(rows("one", "new", 2, 9), rows("analysis", "new", 3, 10, { slim: true }))).toBe("new");
  expect(modelOf(rows("one", "new", 2, 10), rows("two", "newer", 3, 4))).toBe("new");
  expect(modelOf(rows("one", "new", 2, 10), rows("two", "newer", 3, 10))).toBe("newer");
});
