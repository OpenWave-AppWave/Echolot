import { expect, it } from "vitest";
import { isTodays } from "@/lib/text";
import { choose } from "./versions";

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
