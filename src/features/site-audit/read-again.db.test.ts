import { gunzipSync, gzipSync } from "node:zlib";
import { and, asc, eq, inArray } from "drizzle-orm";
import { afterAll, beforeEach, expect, it } from "vitest";
import { db } from "@/platform/db/client";
import { finding, firm, page, rawResponse, run, site, siteProbe } from "@/platform/db/schema";
import { newMember, newSite } from "@/test/sites";
import { readingOf } from "./content/page-reading";
import type { FilesHeld } from "./content/held";
import { pageFacts } from "./page-facts";
import { isReadOld, readAgain } from "./read-again";

beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

const at = new Date(Date.now() - 86_400_000);
const DATA = { "@type": "Service", name: "Naprawa", offers: { "@type": "AggregateOffer", lowPrice: 2000, highPrice: 15000, priceCurrency: "PLN" } };
const HTML = `<html lang="pl"><head><title>Naprawa</title><script type="application/ld+json">${JSON.stringify(DATA)}</script></head><body><h1>Naprawa</h1><p>Naprawa kosztuje od 2 tys. do 15 tys. zł brutto za cały zakres prac przy domu i w ogrodzie, z dojazdem.</p><p>${"Sadzimy drzewa i krzewy w ogrodach przy domach. ".repeat(20)}</p></body></html>`;

it("[U.2] [U.5] reads the prices of the stored pages again, and leaves the stored answers as they are", async () => {
  const by = await newMember();
  const { id: siteId } = await newSite("example.com", { brand: "Ogrody Lipa", confirmedAt: at, confirmedBy: by, businessType: "national_service", services: ["Naprawa"], locationCode: 2616 });
  const [{ id: pageId }] = await db.insert(page).values({ siteId, address: "/", kind: "home", studied: true }).returning();
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "point_zero", status: "done", createdAt: at, finishedAt: at }).returning();
  const raw = async (text: string) => (await db.insert(rawResponse).values({ siteId, body: gzipSync(JSON.stringify({ text })), bytes: text.length }).returning())[0].id;
  const probe = { siteId, runId, at, statusCode: 200 };
  const [{ id: firmId }] = await db.insert(firm).values({ siteId, name: "Zielony Dom", host: "rival.example", reason: "{}" }).returning();
  const html = await raw(HTML);
  const now = readingOf(HTML, { language: "pl", services: ["Naprawa"], city: null, phones: [], register: [] }, { description: null, h1: 1 });
  // As older code stored it: it read "2 tys." as 3.
  const reading = { ...now, pricesRead: undefined, offers: [{ said: "2000 - 15000 PLN", name: "Naprawa", state: "differs" as const, page: { said: "2 - 15 PLN", sentence: "Naprawa kosztuje od 2 tys. do 15 tys. zł." } }] };
  const stale = { address: "https://example.com/", rawId: null, isOfPage: true, missing: [{ amount: "2000", currency: "PLN", sentence: "2 000 zł" }], count: 1 };
  await db.insert(siteProbe).values([
    { ...probe, kind: "page", address: "/", pageId, rawResponseId: html, facts: { page: pageFacts(HTML, "https://example.com/"), headers: {}, hops: [] } },
    { ...probe, kind: "markdown", address: "/", pageId, rawResponseId: await raw("Naprawa: 2 000-15 000 zł brutto."), facts: { headers: { "content-type": "text/markdown" } } },
    { ...probe, kind: "content", address: "/", pageId, facts: { state: "found", reading } },
    { ...probe, kind: "content", address: "files", facts: { state: "found", files: [stale], documents: [] } },
    // As the step stores a competitor's page: its reading, and no facts of the visit.
    { ...probe, kind: "firm_content", firmId, address: "https://rival.example/", finalAddress: "https://rival.example/", rawResponseId: html, facts: { host: "rival.example", answers: 1, reading } },
  ]);
  await db.insert(finding).values({ siteId, runId, stage: 4, strength: "strong", receiver: "task", code: "price_in_data", evidence: "confirmed", tool: "read_website", measuredAt: at, parameters: {}, rawResponseId: html, details: {} });
  const raws = () => db.select().from(rawResponse).orderBy(asc(rawResponse.id));
  const kept = async () => Object.fromEntries((await db.select().from(siteProbe).where(inArray(siteProbe.kind, ["content", "firm_content"]))).map(({ address, facts }) => [address, facts as { state: string; reading?: typeof reading; files?: FilesHeld["files"] }]));
  const before = await raws();

  expect(await isReadOld(runId)).toBe(true);
  // Who asks while it is read gets that reading, not one more.
  const first = readAgain(siteId, runId);
  expect(readAgain(siteId, runId)).toBe(first);
  await first;
  expect(await isReadOld(runId)).toBe(false);

  const after = await kept();
  expect(after["/"].reading!.offers).toMatchObject([{ state: "agree" }]);
  expect(after["https://rival.example/"].reading!.offers).toMatchObject([{ state: "agree" }]);
  expect(after.files).toMatchObject({ state: "found", files: [{ isOfPage: true, count: 0 }] });
  expect(await db.$count(finding, eq(finding.code, "price_in_data"))).toBe(0);
  expect(await raws()).toEqual(before);
  expect(gunzipSync(before.find(({ id }) => id === html)!.body).toString()).toContain("tys.");
  await readAgain(siteId, runId);
  expect(await kept()).toEqual(after);

  // With the page no longer kept, what was read of it stands.
  await db.update(siteProbe).set({ rawResponseId: null }).where(eq(siteProbe.kind, "page"));
  await db.update(siteProbe).set({ facts: { state: "found", reading } }).where(and(eq(siteProbe.kind, "content"), eq(siteProbe.address, "/")));
  await readAgain(siteId, runId);
  expect((await kept())["/"].reading!.offers).toMatchObject([{ state: "differs" }]);
});
