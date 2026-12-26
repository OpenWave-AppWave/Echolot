import { expect, it } from "vitest";
import { isTodays } from "@/lib/text";
import { choose } from "./versions";
import { readFor } from "./zero";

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

it("[L.2] a later reading of the same version stands in for one that failed or is missing, and never for a usable one", () => {
  const [usable, failed] = rows("reader", 1, 2).map((one, i) => ({ ...one, runId: "own", slim: true, problem: i ? "wrong_shape" : null }));
  const later = (answerId: string, more: Partial<Row> = {}) => ({ ...usable, answerId, runId: "later", readAt: new Date(2026, 11, 2), ...more }) as Row;
  const from = (...more: Row[]) => [...readFor([usable, failed, ...more], "own", { valid: 3, isAlone: true, outdated: new Set() }).chosen!.readings.values()].sort((a, b) => a.answerId.localeCompare(b.answerId)).map(({ runId, problem }) => problem ?? runId);
  expect(from()).toEqual(["own", "wrong_shape"]);
  expect(from(...["0", "1", "2"].map((id) => later(id)))).toEqual(["own", "later", "later"]);
  expect(from(...["0", "1", "2"].map((id) => later(id, { slim: false })))).toEqual(["own", "later", "later"]);
  expect(from(later("2", { problem: "wrong_shape" }), later("1", { model: "other" }))).toEqual(["own", "wrong_shape"]);
});

it("[U.7] a run alone takes over a reading that was finished later, only with the same register", () => {
  const [own] = rows("reader", 1, 1).map((one) => ({ ...one, runId: "own", madeWith: "a" }));
  const later = (runId: string, day: number, madeWith: string) => ({ ...own, id: runId, runId, madeWith, readAt: new Date(2026, 11, day) });
  const [other, open, sure] = [later("other", 2, "b"), later("open", 3, "a"), later("sure", 4, "a")];
  const from = (...more: Row[]) => readFor([own, ...more], "own", { valid: 1, isAlone: true, outdated: new Set(), unfinished: new Set([own, open]) }).chosen!.readings.get("0")!.runId;
  expect(from(other, open)).toBe("own");
  expect(from(other, open, sure)).toBe("sure");
});
