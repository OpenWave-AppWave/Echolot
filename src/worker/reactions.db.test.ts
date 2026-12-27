import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, expect, it, vi } from "vitest";
import { checkChanges } from "@/features/cycles/server";
import { db } from "@/platform/db/client";
import { indexNow, page, runPlan } from "@/platform/db/schema";
import { recordSiteChange } from "@/platform/runs/events";
import { newSite } from "@/test/sites";
import { afterChange, CHECK_CHANGES, react } from "./reactions";

vi.mock("@/features/cycles/server", () => ({ checkChanges: vi.fn(async () => []) }));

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
  const sent: string[] = [];
  const boss = { send: async (...[queue, job]: unknown[]) => { expect(queue).toBe(CHECK_CHANGES); sent.push((job as { siteId: string }).siteId); return null; } };
  const last = await react(boss, null);
  expect(await planOf(on.siteId)).toBeUndefined();
  await on.change();
  await off.change();
  const next = await react(boss, last);
  expect(next).toBeGreaterThan(last);
  expect(sent.sort()).toEqual([on.siteId, off.siteId].sort());
  for (const siteId of sent) await afterChange(boss, siteId);
  expect(await planOf(on.siteId)).toMatchObject({ kind: "submission" });
  expect((await planOf(on.siteId)).startsAt.getTime()).toBeLessThan(Date.now() + 3 * 60_000);
  expect(await planOf(off.siteId)).toBeUndefined();
  // Nothing new: nothing follows.
  expect(await react(boss, next)).toBe(next);
  expect(sent).toHaveLength(2);
});

it("[D.7] a changed page is read again first and told to search engines after it, and a check that fails is tried again before that", async () => {
  const { id: siteId } = await newSite(`kolejnosc-${randomBytes(4).toString("hex")}.example`);
  await db.insert(indexNow).values({ siteId, key: "invented-key", enabledAt: new Date(Date.now() - 1000) });
  const [{ id: pageId }] = await db.insert(page).values({ siteId, address: "/oferta" }).returning();
  await db.transaction((tx) => recordSiteChange(tx, { siteId, pageId, at: new Date(), field: "price", before: "199 zł", after: "249 zł", planned: false }));
  const plans = () => db.$count(runPlan, eq(runPlan.siteId, siteId));
  vi.mocked(checkChanges).mockRejectedValueOnce(new Error("no answer"));
  const boss = { send: vi.fn(async () => null) };
  await expect(afterChange(boss, siteId)).rejects.toThrow();
  expect(await plans()).toBe(0);
  let toldBefore: number | null = null;
  vi.mocked(checkChanges).mockImplementationOnce(async () => ((toldBefore = await plans()), [siteId]));
  await afterChange(boss, siteId);
  expect(checkChanges).toHaveBeenLastCalledWith(siteId);
  expect([toldBefore, await plans()]).toEqual([0, 1]);
  // [P.5] What was wrong once is read again some minutes later.
  expect(boss.send).toHaveBeenCalledExactlyOnceWith(CHECK_CHANGES, { siteId }, { startAfter: 300 });
});
