import { expect, it } from "vitest";
import type { Row } from "./versions";
import { inForce, readFor, rowsAlone } from "./zero";

const rows = (runId: string, model: string, day: number, count: number, { failed = 0, slim = false } = {}) =>
  Array.from({ length: count }, (_, i) => ({ id: `${runId} ${i}`, answerId: `${i}`, runId, model, canonical: `${model}-1`, promptVersion: 1, slim, problem: i < failed ? "wrong_shape" : null, readAt: new Date(2026, 11, day) }) as Row);
const own = rows("zero", "old", 1, 10);
const asked = (model: string, day = 3) => ({ model, canonical: `${model}-1`, promptVersion: 1, at: new Date(2026, 11, day) });
const rereads = new Map([["one", asked("new")], ["two", asked("newer")]]);
const modelOf = (...more: Row[][]) => inForce([own, ...more].flat(), 10, "zero", rereads)?.model ?? null;

it("[L.2] point zero moves to the newest version that a person had read all of it, and to nothing else", () => {
  expect(modelOf()).toBeNull();
  expect(modelOf(rows("one", "new", 2, 9))).toBeNull();
  expect(modelOf(rows("one", "new", 2, 10, { failed: 2 }))).toBeNull();
  expect(modelOf(rows("one", "new", 2, 10, { failed: 1 }))).toBe("new");
  // An analysis read them against the website of its own day.
  expect(modelOf(rows("analysis", "new", 2, 10))).toBeNull();
  expect(modelOf(rows("one", "new", 2, 9), rows("analysis", "new", 3, 10))).toBeNull();
  // Without a register every day is the same, but nobody asked for a new reading yet.
  expect(inForce([...own, ...rows("analysis", "new", 2, 10, { slim: true })], 10, "zero", new Map())).toBeUndefined();
  expect(modelOf(rows("one", "new", 2, 9), rows("analysis", "new", 2, 10, { slim: true }))).toBe("new");
  // Made after the last request, it was not there to be taken.
  expect(modelOf(rows("one", "new", 2, 9), rows("analysis", "new", 4, 10, { slim: true }))).toBeNull();
  expect(modelOf(rows("one", "new", 2, 10), rows("two", "newer", 3, 4))).toBe("new");
  expect(modelOf(rows("one", "new", 2, 10), rows("two", "newer", 3, 10))).toBe("newer");
});

it("[L.2] point zero goes back to an earlier version when a person asks for it, also with nothing left to read, and another dated name is another version", () => {
  const stored = [own, rows("one", "new", 2, 10), rows("two", "newer", 3, 10)].flat();
  const after = (...more: [string, ReturnType<typeof asked>][]) => inForce(stored, 10, "zero", new Map([...rereads, ...more]))?.model;
  expect(after()).toBe("newer");
  expect(after(["three", asked("new")])).toBe("new");
  expect(after(["three", asked("old")])).toBe("old");
  expect(after(["three", { ...asked("old"), canonical: "old-2" }])).toBe("newer");
});

it("[L.2] a later ordinary reading fills nothing of a run alone; a run that reads point zero again does, and takes what was there without the register", () => {
  const some = (runId: string, day: number, ids: string[], more: Partial<Row> = {}) => rows(runId, "old", day, 6).filter(({ answerId }) => ids.includes(answerId)).map((one) => ({ ...one, ...more }) as Row);
  // 0 is usable, 1 to 4 failed and 5 is missing.
  const stored = [...some("zero", 1, ["0"]), ...some("zero", 1, ["1", "2", "3", "4"], { problem: "wrong_shape" }), ...some("analysis", 2, ["0", "1", "5"]), ...some("analysis", 2, ["2"], { slim: true }), ...some("late", 5, ["3"], { slim: true })];
  const read = (these: Row[], rereads = new Map<string, ReturnType<typeof asked>>()) => {
    const { chosen, isOwn, readAgain } = readFor(these, "zero", { valid: 6, isAlone: true, outdated: new Set(), rereads });
    const from = [...chosen!.readings.values()].sort((a, b) => a.answerId.localeCompare(b.answerId)).map(({ answerId, runId, problem }) => `${answerId} ${problem ?? runId}`);
    expect(new Set(rowsAlone(these, "zero", asked("old"), { rereads, outdated: new Set() }).flatMap(({ id, problem }) => (problem ? [] : [id])))).toEqual(new Set([...chosen!.readings.values()].flatMap(({ id, problem }) => (problem ? [] : [id]))));
    return { from, isOwn, readAgain };
  };
  const failed = "wrong_shape";
  expect(read(stored)).toEqual({ from: ["0 zero", `1 ${failed}`, `2 ${failed}`, `3 ${failed}`, `4 ${failed}`], isOwn: true, readAgain: null });
  // Another version that was asked for changes nothing here.
  expect(read(stored, new Map([["again", asked("new")]])).from).toHaveLength(5);
  const again = new Map([["again", asked("old")]]);
  expect(read([...stored, ...some("again", 4, ["1", "5"])], again)).toEqual({ from: ["0 zero", "1 again", "2 analysis", `3 ${failed}`, `4 ${failed}`, "5 again"], isOwn: false, readAgain: new Date(2026, 11, 4) });
});

it("[L.2] a return that takes only what an ordinary reading made does not say that it was read again", () => {
  const stored = [...rows("zero", "old", 1, 10, { failed: 10 }), ...rows("analysis", "old", 2, 10), ...rows("one", "new", 3, 10)];
  const read = (...more: [string, ReturnType<typeof asked>][]) => readFor(stored, "zero", { valid: 10, isAlone: true, outdated: new Set(), rereads: new Map([["one", asked("new")], ...more]) });
  expect(read()).toMatchObject({ isReread: true, isOwn: false, readAgain: new Date(2026, 11, 3) });
  expect(read(["two", asked("old", 4)])).toMatchObject({ isReread: true, isOwn: false, readAgain: null });
});
