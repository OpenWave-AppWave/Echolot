import { afterEach, expect, it, vi } from "vitest";
import { siteCounts } from "./counts";

const read = vi.hoisted(() => ({ traffic: async () => 0, facts: async (): Promise<number | null> => 0, connections: async () => 0 }));
vi.mock("@/features/sites", () => ({ openDisagreements: () => read.facts(), connectionsLeft: () => read.connections() }));
vi.mock("@/platform/db/inspections", () => ({ pagesOutOfIndex: () => read.traffic() }));
vi.mock("@/platform/db/client", () => ({ withoutQueryValues: (work: Promise<unknown>) => work }));
const log = vi.spyOn(console, "error").mockImplementation(() => {});
afterEach(() => void log.mockClear());

it("a count that is read is given, also a zero", async () => {
  Object.assign(read, { facts: async () => 3, connections: async () => 0 });
  expect(await siteCounts("one")).toEqual({ traffic: 0, facts: 3, connections: 0 });
});

it("a register that was never built gives no count and is no failure", async () => {
  Object.assign(read, { facts: async () => null, connections: async () => 2 });
  expect(await siteCounts("one")).toEqual({ traffic: 0, facts: undefined, connections: 2 });
  expect(log).not.toHaveBeenCalled();
});

it("a count that fails is unknown, leaves the other one and says nothing about the data", async () => {
  Object.assign(read, { facts: async () => { throw new TypeError("secret value"); }, connections: async () => 2 });
  expect(await siteCounts("one")).toEqual({ traffic: 0, facts: undefined, connections: 2 });
  expect(log.mock.calls).toEqual([["count of facts not read (TypeError)"]]);
});

it("the pages out of the index are counted apart, and unknown when they cannot be read", async () => {
  Object.assign(read, { traffic: async () => 2, facts: async () => 1, connections: async () => 4 });
  expect(await siteCounts("one")).toEqual({ traffic: 2, facts: 1, connections: 4 });
  Object.assign(read, { traffic: async () => { throw new Error("secret value"); } });
  expect(await siteCounts("one")).toEqual({ traffic: undefined, facts: 1, connections: 4 });
  expect(log.mock.calls).toEqual([["count of traffic not read (Error)"]]);
});
