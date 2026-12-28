import { expect, it, vi } from "vitest";
import { kept, together } from "./kept";

it("gives the same result until the version changes", async () => {
  const [of, work] = [kept<object>(2), vi.fn(async () => ({}))];
  const first = await of("a", "1", work);
  expect(await of("a", "1", work)).toBe(first);
  expect(await of("a", "2", work)).not.toBe(first);
  expect(work).toHaveBeenCalledTimes(2);
});

it("keeps no failure and no more than it may, the last used ones", async () => {
  const of = kept<string>(2);
  await expect(of("a", "1", async () => { throw new Error("no"); })).rejects.toThrow("no");
  expect(await of("a", "1", async () => "yes")).toBe("yes");
  await of("b", "1", async () => "b");
  await of("a", "1", async () => "again");
  await of("c", "1", async () => "c");
  expect(await of("a", "1", async () => "again")).toBe("yes");
  expect(await of("b", "1", async () => "anew")).toBe("anew");
});

it("asks once for a turn, and again for whoever comes after the question was put", async () => {
  let asked = 0;
  const ask = together(async () => ++asked);
  expect(await Promise.all([ask("a"), ask("a")])).toEqual([1, 1]);
  expect(await ask("a")).toBe(2);
});
