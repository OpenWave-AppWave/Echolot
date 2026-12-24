import { gzipSync } from "node:zlib";
import { inArray } from "drizzle-orm";
import { afterAll, expect, it } from "vitest";
import { db } from "@/platform/db/client";
import { providerCall, rawResponse, run } from "@/platform/db/schema";
import { newSite } from "@/test/sites";
import { dropOldAnswers } from "./retention";

afterAll(() => db.$client.end());

it("old raw answers go, those of point zero and every cost stay", async () => {
  const { id: siteId } = await newSite("old-answers.example");
  const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
  await db.insert(run).values({ siteId, kind: "point_zero", status: "done", createdAt: daysAgo(900), finishedAt: daysAgo(899) });
  const kept = { usedByPointZero: [siteId, 899.5], sharedWithPointZero: [siteId, 905], recent: [siteId, 700], freshList: [null, 5] } as const;
  const gone = { before: [siteId, 950], after: [siteId, 890], oldList: [null, 31] } as const;
  const ids = Object.fromEntries(
    await Promise.all(
      Object.entries({ ...kept, ...gone }).map(async ([name, [owner, days]]) => {
        const [raw] = await db.insert(rawResponse).values({ siteId: owner, body: gzipSync("{}"), bytes: 2, createdAt: daysAgo(days) }).returning();
        await db.insert(providerCall).values({ endpoint: "google_results", mode: "live", siteId: owner, askKey: name, shared: true, parameters: {}, state: "done", cost: "0.5", rawResponseId: raw.id, readAt: daysAgo(days), settledAt: daysAgo(days) });
        return [name, raw.id] as const;
      }),
    ),
  );
  const costs = await db.$count(providerCall);
  await dropOldAnswers(2);
  const left = (await db.select({ id: rawResponse.id }).from(rawResponse).where(inArray(rawResponse.id, Object.values(ids)))).map(({ id }) => id);
  expect(Object.keys(ids).filter((name) => left.includes(ids[name])).sort()).toEqual(Object.keys(kept).sort());
  expect(await db.$count(providerCall)).toBe(costs);
});
