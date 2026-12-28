import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { siteCounts } from "./counts";

const read = vi.hoisted(() => ({ tasks: async (): Promise<number | null> => 0, alerts: async (): Promise<object[]> => [], corrected: async (): Promise<unknown> => null }));
vi.mock("./next", () => ({ nextOf: () => read.corrected(), roundNow: async () => null }));
vi.mock("./round-deps", () => ({ roundDeps: {} }));
vi.mock("@/features/cycles", () => ({ alertsOf: () => read.alerts() }));
vi.mock("@/features/score-report", () => ({ tasksOfNow: () => read.tasks() }));
vi.mock("@/platform/db/client", () => ({ withoutQueryValues: (work: Promise<unknown>) => work }));
const log = vi.spyOn(console, "error").mockImplementation(() => {});
beforeEach(() => void Object.assign(read, { tasks: async () => 0, alerts: async () => [], corrected: async () => null }));
afterEach(() => void log.mockClear());

it("a count that is read is given, also a zero", async () => {
  Object.assign(read, { alerts: async () => [{}, {}, {}] });
  expect(await siteCounts("one")).toEqual({ tasks: 0, changes: 3 });
});

it("a count that fails is unknown, leaves the other one and says nothing about the data", async () => {
  Object.assign(read, { tasks: async () => 2, alerts: async () => { throw new TypeError("secret value"); } });
  expect(await siteCounts("one")).toEqual({ tasks: 2, changes: undefined });
  expect(log.mock.calls).toEqual([["count of changes not read (TypeError)"]]);
});

it("the tasks are counted after a correction was counted in, and are unknown before point zero is scored", async () => {
  let count: number | null = 1;
  Object.assign(read, { tasks: async () => count, corrected: async () => void (await Promise.resolve(), (count = 3)) });
  expect((await siteCounts("one")).tasks).toBe(3);
  Object.assign(read, { corrected: async () => void (count = null) });
  expect((await siteCounts("one")).tasks).toBeUndefined();
  expect(log).not.toHaveBeenCalled();
});
