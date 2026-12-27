import { afterEach, expect, it, vi } from "vitest";
import { siteCounts } from "./counts";

const read = vi.hoisted(() => ({ tasks: async (): Promise<number | null> => 0, alerts: async (): Promise<object[]> => [], corrected: async (): Promise<unknown> => null, ai: async (): Promise<number | null> => 0, traffic: async () => 0, facts: async (): Promise<number | null> => 0, connections: async () => 0 }));
vi.mock("./next", () => ({ nextOf: () => read.corrected() }));
vi.mock("@/features/answers", () => ({ openWrong: () => read.ai() }));
vi.mock("@/features/cycles", () => ({ alertsOf: () => read.alerts() }));
vi.mock("@/features/score-report", () => ({ openTasks: () => read.tasks() }));
vi.mock("@/features/sites", () => ({ openDisagreements: () => read.facts(), connectionsLeft: () => read.connections() }));
vi.mock("@/platform/db/inspections", () => ({ pagesOutOfIndex: () => read.traffic() }));
vi.mock("@/platform/db/client", () => ({ db: { $count: async () => 0 }, withoutQueryValues: (work: Promise<unknown>) => work }));
const log = vi.spyOn(console, "error").mockImplementation(() => {});
afterEach(() => void log.mockClear());

it("a count that is read is given, also a zero", async () => {
  Object.assign(read, { facts: async () => 3, connections: async () => 0 });
  expect(await siteCounts("one")).toEqual({ tasks: 0, changes: 0, ai: 0, traffic: 0, facts: 3, connections: 0 });
});

it("a register that was never built gives no count and is no failure", async () => {
  Object.assign(read, { facts: async () => null, connections: async () => 2 });
  expect(await siteCounts("one")).toEqual({ tasks: 0, changes: 0, ai: 0, traffic: 0, facts: undefined, connections: 2 });
  expect(log).not.toHaveBeenCalled();
});

it("a count that fails is unknown, leaves the other one and says nothing about the data", async () => {
  Object.assign(read, { facts: async () => { throw new TypeError("secret value"); }, connections: async () => 2 });
  expect(await siteCounts("one")).toEqual({ tasks: 0, changes: 0, ai: 0, traffic: 0, facts: undefined, connections: 2 });
  expect(log.mock.calls).toEqual([["count of facts not read (TypeError)"]]);
});

it("the pages out of the index are counted apart, and unknown when they cannot be read", async () => {
  Object.assign(read, { traffic: async () => 2, facts: async () => 1, connections: async () => 4 });
  expect(await siteCounts("one")).toEqual({ tasks: 0, changes: 0, ai: 0, traffic: 2, facts: 1, connections: 4 });
  Object.assign(read, { traffic: async () => { throw new Error("secret value"); } });
  expect(await siteCounts("one")).toEqual({ tasks: 0, changes: 0, ai: 0, traffic: undefined, facts: 1, connections: 4 });
  expect(log.mock.calls).toEqual([["count of traffic not read (Error)"]]);
});

it("the tasks are counted after a correction was counted in, and are unknown before point zero is scored", async () => {
  let count: number | null = 1;
  Object.assign(read, { traffic: async () => 0, facts: async () => 0, connections: async () => 0, tasks: async () => count, corrected: async () => void (await Promise.resolve(), (count = 5)) });
  expect((await siteCounts("one")).tasks).toBe(5);
  Object.assign(read, { corrected: async () => void (count = null) });
  expect((await siteCounts("one")).tasks).toBeUndefined();
  expect(log).not.toHaveBeenCalled();
});

it("the wrong statements are unknown while no answer was read", async () => {
  Object.assign(read, { traffic: async () => 0, facts: async () => 0, connections: async () => 0, tasks: async () => 0, corrected: async () => null, ai: async () => 47 });
  expect((await siteCounts("one")).ai).toBe(47);
  Object.assign(read, { ai: async () => null });
  expect((await siteCounts("one")).ai).toBeUndefined();
  expect(log).not.toHaveBeenCalled();
});

it("the open alerts are counted, and unknown when they cannot be read", async () => {
  Object.assign(read, { ai: async () => 0, alerts: async () => [{}, {}, {}] });
  expect((await siteCounts("one")).changes).toBe(3);
  Object.assign(read, { alerts: async () => { throw new Error("secret value"); } });
  expect((await siteCounts("one")).changes).toBeUndefined();
  expect(log.mock.calls).toEqual([["count of changes not read (Error)"]]);
});
