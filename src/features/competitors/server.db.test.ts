import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeEach, expect, it } from "vitest";
import { dayIn } from "@/lib/days";
import { db } from "@/platform/db/client";
import { firm, followedPhrase, phrase, positionReading, run, site, siteProbe, sourceDomain } from "@/platform/db/schema";
import { newMember, newSite } from "@/test/sites";
import { competitorsView } from "./view";
import { sheetOf, swapProposal, tableOf } from "./server";

const clean = async () => {
  await db.delete(site);
  await db.delete(sourceDomain).where(inArray(sourceDomain.host, ["nowy.example", "portal.example"]));
};
beforeEach(clean);
afterAll(async () => {
  await clean();
  await db.$client.end();
});

const ago = (days: number) => new Date(Date.now() - days * 86_400_000);
const deps = { ai: null, listingNow: async () => null, adsIn: async () => null };
/** A site with one competitor, read at point zero and 30 days later, and one phrase that was read every day. */
async function website() {
  const by = await newMember();
  const { id: siteId } = await newSite("example.com", { brand: "Serwis Kowalski" });
  const [{ id: firmId }] = await db.insert(firm).values({ siteId, name: "Rywal Kawa", host: "rywal.example", listingId: "1", reason: "seen", since: ago(70) }).returning();
  for (const [kind, days, domains, reviews] of [["point_zero", 40, 30, 60], ["cycle", 10, 41, 90]] as const) {
    const at = ago(days);
    const [{ id: runId }] = await db.insert(run).values({ siteId, kind, status: "done", createdAt: at, finishedAt: at }).returning();
    await db.insert(siteProbe).values([
      { siteId, runId, at, kind: "firm", firmId, address: "clean rywal.example", facts: { domains, isWhole: true, hosts: [] } },
      { siteId, runId, at, kind: "firm", firmId, address: "listing rywal.example", facts: { listing: { id: "1", reviews, rating: 4.6 } } },
      { siteId, runId, at, kind: "links", address: "clean", ...(kind === "cycle" ? { problem: "module_inactive" as const, facts: {} } : { facts: { domains: 12, isWhole: true } }) },
      { siteId, runId, at, kind: "labs", address: "traffic", facts: { sites: [{ host: "rywal.example", months: [{ month: "2026-10", visits: domains, phrases: 9 }] }] } },
    ]);
  }
  const [{ id: phraseId }] = await db.insert(phrase).values({ siteId, text: "naprawa ekspresu", country: "PL", language: "pl", origin: "idea" }).returning();
  const [{ id: followedId }] = await db.insert(followedPhrase).values({ phraseId, siteId, purpose: "offer", locationCode: 2616, core: true, onMaps: false, addedBy: by, addedAt: ago(70) }).returning();
  await db.insert(positionReading).values(Array.from({ length: 41 }, (_, i) => ({ followedId, siteId, surface: "google" as const, day: dayIn(ago(i), "Europe/Warsaw"), rank: 8, url: "https://example.com/", top: { organic: { "rywal.example": i < 20 ? 3 : 12, "nowy.example": 2, "portal.example": 1 }, paid: [] } })));
  return { siteId, firmId };
}

it("[J.2] the table is made of what is stored: the newest reading against point zero, and what is not known with its reason", async () => {
  const { siteId, firmId } = await website();
  const { rows, phrases } = (await tableOf(siteId, deps))!;
  expect(rows[1]).toMatchObject({ id: firmId, domains: { now: { value: { count: 41 } }, since: { then: { count: 30 }, now: { count: 41 } } }, reviews: { now: { value: { count: 90 } }, since: { then: { count: 60 }, now: { count: 90 } } }, above: { now: { value: { hits: 1, of: 1 } }, since: { then: { hits: 0, of: 1 }, now: { hits: 1, of: 1 } } }, recommended: { now: null, why: "not_measured" } });
  expect(rows[0]).toMatchObject({ id: null, name: "Serwis Kowalski", domains: { now: null, why: "no_access" }, reviews: { now: null, why: "not_measured" } });
  expect(phrases).toEqual([{ phrase: "naprawa ekspresu", above: [firmId] }]);
  expect(await sheetOf(siteId, firmId, deps.adsIn)).toMatchObject({ firm: { name: "Rywal Kawa" }, reading: { clean: { count: 41 }, listing: { reviews: 90 } }, traffic: [{ visits: 41 }] });
  // One that left the list, or is of another site, has no sheet.
  expect(await sheetOf((await newSite("example.pl")).id, firmId, deps.adsIn)).toBeNull();
});

it("[J.2] a firm that could not be held against an earlier reading is named, and nothing is called unchanged", async () => {
  const { siteId, firmId } = await website();
  await db.update(site).set({ confirmedAt: ago(70) }).where(eq(site.id, siteId));
  const [{ id: runId }] = await db.select({ id: run.id }).from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "cycle")));
  const at = ago(10);
  const kept = { to: at.toISOString(), changes: [] };
  await db.insert(siteProbe).values([{ siteId, runId, at, kind: "web", address: "changes", facts: { ...kept, from: null } }, { siteId, runId, at, kind: "firm", firmId, address: `changes ${firmId}`, facts: { ...kept, from: null, parts: [] } }]);
  const view = () => competitorsView(siteId, { ...deps, runs: [], taskOf: () => null });
  expect(await view()).toMatchObject({ isFirst: true, missed: ["Rywal Kawa"], toDo: [], toKnow: [] });
  await db.update(siteProbe).set({ facts: { ...kept, from: ago(40).toISOString(), parts: ["site"] } }).where(eq(siteProbe.address, `changes ${firmId}`));
  expect(await view()).toMatchObject({ isFirst: false, missed: [] });
});

it("[J.2] a firm that joined later is not compared with point zero, and its newest listing wins whatever it is stored under", async () => {
  const { siteId, firmId } = await website();
  await db.update(firm).set({ since: ago(20) }).where(eq(firm.id, firmId));
  const [{ id: runId }] = await db.select({ id: run.id }).from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "point_zero")));
  await db.insert(siteProbe).values({ siteId, runId, at: ago(40), kind: "firm", firmId, address: "listing 1", facts: { listing: { id: "1", reviews: 5, rating: 4 } } });
  const { rows } = (await tableOf(siteId, deps))!;
  expect(rows[1]).toMatchObject({ reviews: { now: { value: { count: 90 } }, since: null }, domains: { now: { value: { count: 41 } }, since: null }, above: { since: null } });
});

it("[J.1] a website is proposed once its kind is known to be a firm, and not after it was refused", async () => {
  const { siteId } = await website();
  // The last of the list, which stands above us nowhere.
  await db.insert(firm).values({ siteId, name: "Ekspres Plus", host: "drugi.example", reason: "seen" });
  expect(await swapProposal(siteId, [])).toBeNull();
  await db.insert(sourceDomain).values([{ host: "nowy.example", type: "competitor", typedBy: "rule" }, { host: "portal.example", type: "directory", typedBy: "rule" }]);
  expect(await swapProposal(siteId, [])).toMatchObject({ kind: "add", key: "nowy.example", theirs: { hits: 1, of: 1 } });
  await db.update(site).set({ swapRefused: [{ key: "nowy.example", at: ago(5).toISOString() }] }).where(eq(site.id, siteId));
  expect(await swapProposal(siteId, [])).toBeNull();
});
