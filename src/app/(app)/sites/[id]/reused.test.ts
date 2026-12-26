import { expect, it, vi } from "vitest";
import { reused } from "./reused";

it("gives the last result again only when allowed, within its time, and never a failed one", async () => {
  const keep = reused<number>(100);
  const work = vi.fn(async () => work.mock.calls.length);
  expect(await keep("a", work, true, 0)).toBe(1);
  expect(await keep("a", work, true, 99)).toBe(1);
  expect(await keep("a", work, false, 99)).toBe(2);
  expect(await keep("a", work, true, 199)).toBe(3);
  expect(await keep("b", work, true, 199)).toBe(4);
  await expect(keep("c", () => Promise.reject(new Error("no")), true, 0)).rejects.toThrow("no");
  expect(await keep("c", work, true, 1)).toBe(5);
});
