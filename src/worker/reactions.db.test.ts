import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, expect, it } from "vitest";
import { db } from "@/platform/db/client";
import { indexNow, page, runPlan } from "@/platform/db/schema";
import { recordSiteChange } from "@/platform/runs/events";
import { newSite } from "@/test/sites";
import { react } from "./reactions";

afterAll(() => db.$client.end());

it("[F8.3] a stored change plans its submission within minutes, only where IndexNow is on", async () => {
  const siteWith = async (enabledAt: Date | null) => {
    const { id: siteId } = await newSite(`reakcja-${randomBytes(4).toString("hex")}.example`);
    await db.insert(indexNow).values({ siteId, key: "invented-key", enabledAt });
    const [{ id: pageId }] = await db.insert(page).values({ siteId, address: "/oferta" }).returning();
    return { siteId, change: () => db.transaction((tx) => recordSiteChange(tx, { siteId, pageId, at: new Date(), field: "title", before: "a", after: "b", planned: false })) };
  };
  const planOf = async (siteId: string) => (await db.select().from(runPlan).where(eq(runPlan.siteId, siteId)))[0];
  const [on, off] = [await siteWith(new Date(Date.now() - 1000)), await siteWith(null)];
  await on.change();
  // A worker that starts takes nothing up from before: the hourly planner does.
  const last = await react(null);
  expect(await planOf(on.siteId)).toBeUndefined();
  await on.change();
  await off.change();
  expect(await react(last)).toBeGreaterThan(last);
  expect(await planOf(on.siteId)).toMatchObject({ kind: "submission" });
  expect((await planOf(on.siteId)).startsAt.getTime()).toBeLessThan(Date.now() + 3 * 60_000);
  expect(await planOf(off.siteId)).toBeUndefined();
});
