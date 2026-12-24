import { afterAll, beforeEach, expect, it } from "vitest";
import { db } from "@/platform/db/client";
import { websiteTurn } from "@/platform/db/schema";
import { takeTurn } from "./turn";

beforeEach(async () => void (await db.delete(websiteTurn)));
afterAll(() => db.$client.end());

it("[W2.1] a website is asked at most once a second, however many ask, and others do not wait for it", async () => {
  const times: number[] = [];
  const asker = async (host: string) => {
    for (let i = 0; i < 2; i++) {
      await takeTurn(host, undefined, 1100);
      times.push(performance.now());
    }
  };
  const started = performance.now();
  await Promise.all([asker("firm.example"), asker("www.Firm.example"), takeTurn("other.example", undefined, 1100).then(() => expect(performance.now() - started).toBeLessThan(900))]);
  times.sort((a, b) => a - b);
  expect(times).toHaveLength(4);
  for (const [i, at] of times.slice(1).entries()) expect(at - times[i]).toBeGreaterThan(1000);
});

it("a run that is stopped waits no longer", async () => {
  await takeTurn("firm.example", undefined, 60_000);
  const stop = new AbortController();
  const waits = takeTurn("firm.example", stop.signal, 60_000);
  stop.abort(new Error("stopped"));
  await expect(waits).rejects.toThrow();
});
