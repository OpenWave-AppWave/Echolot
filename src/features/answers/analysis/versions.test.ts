import { expect, it } from "vitest";
import { isTodays } from "@/lib/text";
import { choose, readFor } from "./versions";

type Row = Parameters<typeof choose>[0][number];
const rows = (model: string, day: number, count: number, failed = 0) => Array.from({ length: count }, (_, i) => ({ id: `${model} ${i}`, answerId: `${i}`, model, promptVersion: 1, problem: i < failed ? "wrong_shape" : null, readAt: new Date(2026, 11, day) }) as Row);

it("[L.2] a report speaks from one version: the newest that read the answers, not one that failed on them", () => {
  const modelOf = (...of: Row[][]) => choose(of.flat(), 10)?.version.model;
  expect(choose([], 10)).toBeNull();
  expect(modelOf(rows("old", 1, 10), rows("new", 2, 10))).toBe("new");
  expect(modelOf(rows("old", 1, 10), rows("new", 2, 3))).toBe("old");
  expect(modelOf(rows("old", 1, 10), rows("new", 2, 10, 4))).toBe("old");
  expect(modelOf(rows("old", 1, 10), rows("new", 2, 10, 10))).toBe("old");
  // One answer nobody can read does not hold the old version for ever.
  expect(choose([...rows("old", 1, 10), ...rows("new", 2, 10, 1)], 10)).toMatchObject({ version: { model: "new" }, read: 10, failed: 1 });
  // A second try that worked takes the place of the first.
  expect(choose([...rows("new", 2, 10, 5), ...rows("new", 1, 10)], 10)).toMatchObject({ read: 10, failed: 0 });
});

it("[W5c] a cited title is today's when it is only cut or lacks the name of the website", () => {
  for (const cited of ["Cennik – Serwis Kowalski", "cennik", "Cennik | Serwis Kowalski"]) expect(isTodays(cited, "Cennik - Serwis Kowalski")).toBe(cited !== "Cennik | Serwis Kowalski");
  expect(isTodays("Naprawa ekspresów do ka...", "Naprawa ekspresów do kawy w Krakowie")).toBe(true);
  expect(isTodays("Cennik 2025", "Cennik 2026")).toBe(false);
  expect(isTodays("Cennik", "Cennik napraw")).toBe(false);
});

it("[U.7] a new name takes its answers out of the version of the report and never brings an older model back", () => {
  const made = (promptVersion: number, day: number, runId: string) => rows("reader", day, 10).map((one) => ({ ...one, promptVersion, runId, slim: promptVersion === 2 }));
  const [first, second] = [made(1, 1, "own"), made(2, 2, "later")];
  const outdated = new Set(second.slice(0, 3));
  const { chosen } = readFor([...first, ...second], "own", { valid: 10, isAlone: false, outdated });
  expect(chosen).toMatchObject({ version: { promptVersion: 2 }, valid: 10, read: 7 });
  expect(chosen!.readings.has("0")).toBe(false);
});

it("[U.7] a run alone takes the first later full reading of its own version for an outdated one, and no other", () => {
  const [own, answered] = rows("reader", 1, 2).map((one) => ({ ...one, runId: "own", slim: true }));
  const later = (id: string, day: number, more: Partial<Row> = {}) => ({ ...own, id, runId: id, slim: false, readAt: new Date(2026, 11, day), ...more }) as Row;
  const read = (...more: Row[]) => readFor([own, answered, ...more], "own", { valid: 2, isAlone: true, outdated: new Set([own]) }).chosen!;
  const others = [later("failed", 2, { problem: "wrong_shape" }), later("model", 2, { model: "other" }), later("prompt", 2, { promptVersion: 2 })];
  expect(read(...others)).toMatchObject({ read: 1, valid: 2 });
  const found = read(...others, later("second", 4), later("first", 3), later("answered", 3, { answerId: answered.answerId }));
  expect([own, answered].map(({ answerId }) => found.readings.get(answerId)!.runId)).toEqual(["first", "own"]);
});

it("[U.7] a point zero cut by an update speaks from the first version that read all of its answers, and never from two", () => {
  const made = (runId: string, day: number, model: string, count: number, failed = 0) => rows(model, day, count, failed).map((one) => ({ ...one, id: `${runId} ${one.id}`, runId, promptVersion: runId === "own" ? 1 : 2 }));
  const own = made("own", 1, "reader", 4);
  const read = (stored: Row[], isCut = true) => {
    const { chosen, isOwn } = readFor(stored, "own", { valid: 10, isAlone: true, outdated: new Set(), isCut });
    return [chosen!.read, isOwn, ...new Set([...chosen!.readings.values()].map(({ runId }) => runId))];
  };
  const [part, broken] = [made("part", 2, "other", 9), made("broken", 3, "third", 10, 2)];
  expect(read([...own, ...part, ...broken])).toEqual([4, true, "own"]);
  const whole = [...own, ...part, ...broken, ...made("whole", 4, "reader", 10, 1)];
  expect(read(whole)).toEqual([10, false, "whole"]);
  // Neither another reading nor another model that comes later moves it.
  expect(read([...whole, ...made("again", 5, "reader", 10).slice(1), ...made("newer", 6, "newer", 10), ...made("rest", 6, "other", 10)])).toEqual([10, false, "whole"]);
  expect(read(whole, false)).toEqual([4, true, "own"]);
});

it("[U.7] a run alone takes over a reading that was finished later, only with the same register", () => {
  const [own] = rows("reader", 1, 1).map((one) => ({ ...one, runId: "own", madeWith: "a" }));
  const later = (runId: string, day: number, madeWith: string) => ({ ...own, id: runId, runId, madeWith, readAt: new Date(2026, 11, day) });
  const [other, open, sure] = [later("other", 2, "b"), later("open", 3, "a"), later("sure", 4, "a")];
  const from = (...more: Row[]) => readFor([own, ...more], "own", { valid: 1, isAlone: true, outdated: new Set(), unfinished: new Set([own, open]) }).chosen!.readings.get("0")!.runId;
  expect(from(other, open)).toBe("own");
  expect(from(other, open, sure)).toBe("sure");
});
