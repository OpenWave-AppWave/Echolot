import { afterAll, beforeEach, expect, it } from "vitest";
import { db } from "@/platform/db/client";
import { bingFeed, botHit, followedPhrase, googleSource, phrase, positionReading, run, searchRow, site, sitemapAddress } from "@/platform/db/schema";
import { newMember, newSite } from "@/test/sites";
import { seenBy } from "./sightings";

beforeEach(() => db.delete(site));
afterAll(() => db.$client.end());

it("[U.2] what is stored elsewhere about the website around a run, and only about it", async () => {
  const { id: siteId } = await newSite("wzor.example");
  const from = new Date("2026-12-10T10:00:00Z");
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "trial", status: "done", createdAt: from, finishedAt: new Date("2026-12-10T11:00:00Z") }).returning();
  const [{ id: phraseId }] = await db.insert(phrase).values({ siteId, text: "naprawa", country: "PL", language: "pl", origin: "idea" }).returning();
  const [{ id: followedId }] = await db.insert(followedPhrase).values({ phraseId, siteId, purpose: "offer", city: "Kraków", locationCode: 1011367, core: true, onMaps: false, addedBy: await newMember(), addedAt: from }).returning();
  await db.insert(positionReading).values({ followedId, surface: "google", day: "2026-12-09", siteId, rank: 3, url: "https://wzor.example/naprawa" });
  await db.insert(googleSource).values({ siteId, kind: "gsc", property: "sc-domain:wzor.example", dataProperty: "sc-domain:wzor.example", confirmedAt: from, sync: { sitemaps: [{ path: "https://wzor.example/sitemap.xml", errors: 0, warnings: 0, lastDownloaded: "2026-12-11T08:00:00Z" }] } });
  const searched = { siteId, scope: "all" as const, grain: "page" as const, clicks: 0, position: 4 };
  await db.insert(searchRow).values([
    { ...searched, day: "2026-12-01", keys: ["https://wzor.example/o-nas"], impressions: 7 },
    { ...searched, day: "2026-12-05", keys: ["https://wzor.example/o-nas"], impressions: 2 },
    { ...searched, day: "2026-12-05", keys: ["https://wzor.example/stara"], impressions: 0 },
    { ...searched, day: "2026-10-01", keys: ["https://wzor.example/dawna"], impressions: 9 },
    { ...searched, day: "2026-12-05", keys: ["https://inna.example/"], impressions: 9 },
  ]);
  const hit = { siteId, method: "GET", kind: "page" as const, bot: "GPTBot", status: 200, verdict: "verified" as const, source: "upload" as const, userAgent: "x" };
  await db.insert(botHit).values([
    { ...hit, hash: "a", at: new Date("2026-12-10T12:00:00Z"), path: "/cennik", host: "www.wzor.example" },
    { ...hit, hash: "b", at: new Date("2026-12-10T12:00:00Z"), path: "/obca", host: "inna.example" },
    { ...hit, hash: "c", at: new Date("2026-12-10T12:00:00Z"), path: "/podszyty", host: null, verdict: "spoofed" },
    // Anybody can make a bot ask for these: they stop nothing and are taken for no page.
    { ...hit, hash: "d", at: new Date("2026-12-10T12:00:00Z"), path: "//", host: "wzor.example" },
    { ...hit, hash: "e", at: new Date("2026-12-10T12:00:00Z"), path: "//[x", host: "wzor.example" },
  ]);
  await db.insert(sitemapAddress).values({ siteId, url: "https://wzor.example/kontakt", seenAt: new Date("2026-12-08T00:00:00Z"), isNew: false });
  await db.insert(bingFeed).values({ siteId, url: "https://wzor.example/sitemap.xml", lastCrawl: new Date("2026-12-11T00:00:00Z") });

  const seen = (await seenBy(siteId, runId))!;
  expect(seen.host).toBe("wzor.example");
  expect(seen.all.map(({ store, url }) => [store, url ?? null]).sort()).toEqual([
    ["bots", "https://wzor.example/cennik"],
    ["positions", "https://wzor.example/naprawa"],
    ["search_console", "https://wzor.example/o-nas"],
    ["sitemap", "https://wzor.example/kontakt"],
    ["sitemap_read", null],
    ["sitemap_read", null],
  ]);
});
