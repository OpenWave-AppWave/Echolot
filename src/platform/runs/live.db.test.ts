import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { runEvent, session, site, user, workerReport } from "@/platform/db/schema";
import { newSite } from "@/test/sites";
import { appendEvent } from "./events";
import { lastEventId } from "./flow-data";
import { openStream, pace } from "./live";
import { reportWorker } from "./status";

const by = { id: randomUUID(), sessionId: randomUUID() };
beforeAll(async () => {
  pace.tickMs = 100;
  await db.insert(user).values({ id: by.id, name: "Ola", email: `${by.id}@example.com` });
  await db.insert(session).values({ id: by.sessionId, token: randomUUID(), userId: by.id, expiresAt: new Date(Date.now() + 3_600_000), updatedAt: new Date() });
  await reportWorker(new Date());
});
afterAll(() => db.$client.end());

type Told = { id?: number; event: string; data: { siteId: string; type: string } | null };
async function listen(siteId: string | null, after: number | null) {
  const connection = new AbortController();
  const stream = await openStream({ by, siteId, after }, connection.signal);
  if (!stream) return null;
  const told: Told[] = [];
  let text = "";
  const ended = (async () => {
    for await (const chunk of stream) {
      text += new TextDecoder().decode(chunk);
      const parts = text.split("\n\n");
      text = parts.pop()!;
      for (const part of parts) {
        const field = (name: string) => part.split("\n").find((line) => line.startsWith(`${name}: `))?.slice(name.length + 2);
        if (field("event")) told.push({ id: field("id") ? Number(field("id")) : undefined, event: field("event")!, data: JSON.parse(field("data")!) });
      }
    }
  })();
  return { told, ended, close: () => connection.abort(), stored: () => told.filter(({ event }) => event === "stored") };
}
const store = (siteId: string) => db.transaction((tx) => appendEvent(tx, { siteId, type: "site_changed" }));

it("two pages of a site get each event once and in order; another site's page none; one that comes back gets what it missed", async () => {
  const [mine, other] = [(await newSite("live-a.example")).id, (await newSite("live-b.example")).id];
  const start = await lastEventId();
  const [one, two, all, stranger] = await Promise.all([listen(mine, start), listen(mine, start), listen(null, start), listen(other, start)]);
  for (let i = 0; i < 3; i++) await store(mine);
  await vi.waitFor(() => expect(one!.stored()).toHaveLength(3), 3000);
  one!.close();
  await one!.ended;
  for (let i = 0; i < 3; i++) await store(mine);
  const again = await listen(mine, one!.stored().at(-1)!.id!);
  const ids = (await db.select({ id: runEvent.id }).from(runEvent).where(eq(runEvent.siteId, mine))).map(({ id }) => id).sort((a, b) => a - b);
  await vi.waitFor(() => expect(again!.stored()).toHaveLength(3), 3000);
  await vi.waitFor(() => expect(two!.stored()).toHaveLength(6), 3000);
  expect([...one!.stored(), ...again!.stored()].map(({ id }) => id)).toEqual(ids);
  expect(two!.stored().map(({ id }) => id)).toEqual(ids);
  expect(all!.stored().map(({ id }) => id)).toEqual(ids);
  expect(stranger!.stored()).toEqual([]);
  for (const page of [two, all, stranger, again]) page!.close();
});

it("pages that leave and come back at once share one loop", async () => {
  const query = vi.spyOn(db, "select");
  for (let i = 0; i < 6; i++) {
    const page = await listen(null, null);
    await new Promise((resolve) => setTimeout(resolve, 100));
    page!.close();
    await page!.ended;
  }
  const page = await listen(null, null);
  query.mockClear();
  await new Promise((resolve) => setTimeout(resolve, 1000));
  // At most 10 ticks of 100 ms, and one look with its few queries.
  expect(query.mock.calls.length).toBeLessThan(20);
  query.mockRestore();
  page!.close();
});

it("an id from before a restored backup starts from now and asks for a new drawing", async () => {
  const page = await listen(null, (await lastEventId()) + 1000);
  await vi.waitFor(() => expect(page!.told[0]).toMatchObject({ event: "changed" }));
  page!.close();
});

it("a member has a limited number of open streams, and closing one makes room", async () => {
  const pages = (await Promise.all(Array.from({ length: 30 }, () => listen(null, null)))).filter((page) => page !== null);
  expect(pages).toHaveLength(12);
  expect(await listen(null, null)).toBeNull();
  pages[0].close();
  await pages[0].ended;
  const next = await listen(null, null);
  expect(next).not.toBeNull();
  for (const page of [...pages, next]) page!.close();
});

it("says when the worker falls silent, ends for a removed site and for a member who signed out", { timeout: 20_000 }, async () => {
  const [quiet, gone] = [(await newSite("live-quiet.example")).id, (await newSite("live-gone.example")).id];
  await reportWorker(new Date());
  const [page, lost] = [await listen(quiet, null), await listen(gone, null)];
  const changes = (from: typeof page) => from!.told.filter(({ event }) => event === "changed").length;
  // The first look says it once, whatever tick the loop is at; the next ones find nothing new.
  await new Promise((resolve) => setTimeout(resolve, 5000));
  expect(changes(page)).toBe(1);
  const silent = new Date(Date.now() - 180_000);
  await db.update(workerReport).set({ reportedAt: silent });
  await db.update(site).set({ workerSeenAt: silent });
  await db.delete(site).where(eq(site.id, gone));
  await lost!.ended;
  expect(lost!.told.at(-1)).toMatchObject({ event: "changed" });
  await vi.waitFor(() => expect(changes(page)).toBe(2), 3000);
  // A page drawn before the silence and connected after somebody else was told of it hears of it too.
  const late = await listen(quiet, null);
  await vi.waitFor(() => expect(changes(late)).toBe(1), 3000);
  await vi.waitFor(() => expect(late!.told.at(-1)!.event).toBe("alive"), 3000);
  await db.delete(session).where(eq(session.id, by.sessionId));
  await Promise.all([page!.ended, late!.ended]);
});

it("a page about all sites hears of one that came and one that went", { timeout: 20_000 }, async () => {
  const other = { id: by.id, sessionId: randomUUID() };
  await db.insert(session).values({ id: other.sessionId, token: randomUUID(), userId: by.id, expiresAt: new Date(Date.now() + 3_600_000), updatedAt: new Date() });
  by.sessionId = other.sessionId;
  await reportWorker(new Date());
  const page = await listen(null, null);
  const changes = () => page!.told.filter(({ event }) => event === "changed").length;
  await vi.waitFor(() => expect(changes()).toBe(1), 5000);
  const { id } = await newSite("live-new.example");
  await reportWorker(new Date());
  await vi.waitFor(() => expect(changes()).toBe(2), 5000);
  await db.delete(site).where(eq(site.id, id));
  await vi.waitFor(() => expect(changes()).toBe(3), 5000);
  page!.close();
});
