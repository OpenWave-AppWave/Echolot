import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Compared, RoundDeps } from "@/lib/comparison";
import { siteCounts } from "./counts";

const read = vi.hoisted(() => ({ tasks: async (): Promise<number | null> => 0, alerts: (async () => []) as (deps: Pick<RoundDeps, "compare">) => Promise<object[]>, corrected: async (): Promise<unknown> => null, compare: vi.fn(), asked: new Headers() }));
vi.mock("next/headers", () => ({ headers: async () => read.asked }));
vi.mock("./next", () => ({ nextOf: () => read.corrected(), roundNow: async () => null }));
vi.mock("./round-deps", () => ({ roundDeps: { compare: read.compare } }));
vi.mock("@/features/cycles", () => ({ alertsOf: (_: string, deps: Pick<RoundDeps, "compare">) => read.alerts(deps) }));
vi.mock("@/features/score-report", () => ({ tasksOfNow: () => read.tasks() }));
vi.mock("@/platform/db/client", () => ({ withoutQueryValues: (work: Promise<unknown>) => work }));
const log = vi.spyOn(console, "error").mockImplementation(() => {});
beforeEach(() => void Object.assign(read, { tasks: async () => 0, alerts: async () => [], corrected: async () => null, asked: new Headers() }));
afterEach(() => {
  log.mockClear();
  read.compare.mockReset();
  vi.useRealTimers();
});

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

/** One alert for each wrong fact of the newest measurement, and one more for a change that waits. */
function compares(site: string) {
  let [wrong, changes] = [2, 1];
  read.compare.mockImplementation(async () => ({ state: "ok", wrong: Array.from({ length: wrong }) }) as unknown as Compared);
  Object.assign(read, { alerts: async ({ compare }: Pick<RoundDeps, "compare">) => {
    const found = await compare(site, "zero", "newest");
    return [...(found.state === "ok" ? found.wrong : []), ...Array.from({ length: changes })];
  } });
  return (next: { wrong?: number; changes?: number }) => void ([wrong, changes] = [next.wrong ?? wrong, next.changes ?? changes]);
}

it("pages of a site share one comparison, also those drawn at the same time, and it serves for a short while", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const now = compares("two");
  const changes = async () => (await siteCounts("two")).changes;
  expect(await Promise.all([changes(), changes()])).toEqual([3, 3]);
  expect(await changes()).toBe(3);
  expect(read.compare).toHaveBeenCalledTimes(1);
  // What is not compared is read each time.
  now({ changes: 0 });
  expect(await changes()).toBe(2);
  expect(read.compare).toHaveBeenCalledTimes(1);
  now({ wrong: 5 });
  vi.setSystemTime(Date.now() + 15_001);
  expect(await changes()).toBe(5);
  expect(read.compare).toHaveBeenCalledTimes(2);
});

it("after an action of a member everything is compared again, and the next page has that result", async () => {
  const now = compares("three");
  const changes = async () => (await siteCounts("three")).changes;
  expect(await changes()).toBe(3);
  now({ wrong: 0 });
  read.asked = new Headers({ "next-action": "judge" });
  expect(await changes()).toBe(1);
  read.asked = new Headers();
  expect(await changes()).toBe(1);
  expect(read.compare).toHaveBeenCalledTimes(2);
});

it("a comparison that failed is made again", async () => {
  compares("four");
  read.compare.mockRejectedValueOnce(new Error("no"));
  expect((await siteCounts("four")).changes).toBeUndefined();
  expect((await siteCounts("four")).changes).toBe(3);
});
