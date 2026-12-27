import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { and, eq } from "drizzle-orm";
import { createElement, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import { db } from "@/platform/db/client";
import { run, site, siteProbe } from "@/platform/db/schema";
import { newMember, newSite } from "@/test/sites";
import type { Content } from "../content/material";
import type { CrawlFacts } from "../content/reads";
import { Crawl } from "./content-tables";
import { OutsideStages } from "./outside-stages";

const about = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
const AT = new Date("2026-12-24T10:00:00Z");
vi.mock("next-intl/server", () => ({ getTranslations: async () => createTranslator(about), getFormatter: async () => createFormatter(about), getLocale: async () => "en" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
// The real one draws into the page of a browser.
vi.mock("@/platform/shell/address-sheet", () => ({ AddressSheet: ({ title, about: says, children }: { title: ReactNode; about: string; children: ReactNode }) => createElement("dialog", null, title, " | ", says, " | ", children) }));
beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

async function opened(screen: ReactNode) {
  const stream = await renderToReadableStream(createElement(NextIntlClientProvider, about as unknown as Parameters<typeof NextIntlClientProvider>[0], screen));
  await stream.allReady;
  const text = (await new Response(stream).text()).replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
  return text.slice(text.indexOf(" | "));
}

it("[M.3] a figure in its sheet keeps what weakens it: phrases unread, too few listings, an unknown domain", async () => {
  const { id: siteId } = await newSite("example.com", { brand: "Example", city: "Kraków", confirmedAt: AT, confirmedBy: await newMember() });
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "trial", status: "done" }).returning();
  const probe = { siteId, runId, at: AT } as const;
  const listing = { id: "1", title: "Example", host: "example.com", phone: null, street: null, city: null, category: "Serwis", categoryId: "serwis", more: [], at: null, rating: 4.6, reviews: 12, hasDescription: true, hasHours: true, isClaimed: true };
  await db.insert(siteProbe).values([
    { ...probe, kind: "google", address: "chosen", facts: { phrases: ["naprawa", "serwis"] } },
    { ...probe, kind: "phrase", address: "naprawa", facts: { total: 1, organic: [{ rank: 1, url: "https://example.com/", host: "example.com", title: null, text: null }], overview: false, sources: [], maps: [], panel: [], questions: [] } },
    { ...probe, kind: "listing", address: "own", facts: { listings: [listing], isWhole: true } },
    { ...probe, kind: "listing", address: "category", facts: { category: "Serwis", radius: 20, city: null, isWhole: true, others: 2, reviews: [5, 9] } },
    { ...probe, kind: "links", address: "clean", facts: { state: "empty", domains: 0, isWhole: true, first: [] } },
    { ...probe, kind: "web", address: "mentions", facts: { count: 20, hosts: [{ host: "portal.example", count: 14 }], tone: { positive: null, negative: null, neutral: null } } },
  ]);
  const sheet = async (figure: string) => opened(await OutsideStages({ id: siteId, stage: 2, search: { figure }, typeControl: () => null }));
  expect(await sheet("phrases_high")).toMatch(/Value 1 of 2 1 of 2 were read\. A verdict needs 8\./);
  expect(await sheet("listing_reviews")).toContain("Compared with Median not known. Other listings with a review count: 2, and 5 are needed.");
  expect(await sheet("linking_domains")).toContain("Value no data The DataForSEO database of links does not know this domain. That is not a zero.");
  // [M.2] These two stand outside the headline and open in the same way.
  expect(await sheet("listing_rating")).toMatch(/Value 4\.6 Unit stars, out of 5 Counted from reviews: 12 .*Example 4\.6/);
  expect(await sheet("brand_mentions")).toMatch(/Value 20 .*portal\.example 14 From these websites: 14 of 20 mentions\./);
  // A count of linking websites that was cut short is no exact total in the line under the list either.
  await db.update(siteProbe).set({ facts: { state: "found", domains: 200, isWhole: false, first: [{ host: "portal.example", rank: 10 }] } }).where(and(eq(siteProbe.siteId, siteId), eq(siteProbe.kind, "links")));
  expect(await sheet("linking_domains")).toContain("Showing 1 of at least 200.");
});

it("[M.3] a walk that was cut short counts the least there is, also in the sheet", async () => {
  const facts: CrawlFacts = { status: "no_errors", crawled: 500, most: 500, stopped: "limit_exceeded", read: 480, broken: [{ to: "https://example.com/nie-ma", status: 404, from: [], count: 1 }], brokenLinks: 1, orphans: [], orphanPages: 0, titles: [], repeatedTitles: 0, links: 900, linksPartly: false };
  const sheet = (figure: string, more: Partial<CrawlFacts> = {}) => opened(createElement(Crawl, { content: { crawl: { facts: { ...facts, ...more }, rawId: null, at: AT }, sitemap: null } as unknown as Content, link: () => null, address: () => "/", opened: figure, timeZone: "Europe/Warsaw", t: createTranslator(about) as never, format: createFormatter(about) as never }));
  expect(await sheet("broken_links")).toContain("Value at least 1 Only a part of the website was read.");
  expect(await sheet("repeated_titles")).toContain("Value no data Only a part of the website was read.");
  expect(await sheet("broken_links", { stopped: "empty_queue" })).toMatch(/Value 1 Unit/);
});
