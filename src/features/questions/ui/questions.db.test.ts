import { eq } from "drizzle-orm";
import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import { db } from "@/platform/db/client";
import { phrase, question, questionSet, run, site } from "@/platform/db/schema";
import { asked, newMember, newSite } from "@/test/sites";
import { Questions } from "./questions";

const about = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
vi.mock("next-intl/server", () => ({ getTranslations: async () => createTranslator(about), getFormatter: async () => createFormatter(about) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), notFound: () => null }));
vi.mock("@/components/toast", () => ({ useToast: () => () => {} }));
vi.mock("../actions/questions", () => ({}));
beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

/** A site with one question in its set. */
async function siteWith(isApproved: boolean) {
  const { id: siteId } = await newSite("kowalski.example", { brand: "Serwis Kowalski", city: "Kraków", services: ["naprawa ekspresów"], confirmedAt: new Date() });
  const [{ id: setId }] = await db.insert(questionSet).values({ siteId, version: 1 }).returning();
  await db.insert(question).values(await asked(siteId, setId, 1, "Gdzie naprawić ekspres?"));
  // An approved set takes no more questions.
  if (isApproved) await db.update(questionSet).set({ approvedAt: new Date(), approvedBy: await newMember() }).where(eq(questionSet.id, setId));
  return { siteId, setId };
}
async function page(siteId: string) {
  const node: ReactNode = await Questions({ id: siteId, search: {}, nextStep: "next step", map: () => "the map", startAudit: async () => ({ ok: true }), estimate: "what it costs" });
  return renderToStaticMarkup(createElement(NextIntlClientProvider, about as unknown as Parameters<typeof NextIntlClientProvider>[0], node));
}

it("a draft is a list to check: the controls of a row and the bank are folded, and the cost stands under the approval", async () => {
  const { siteId } = await siteWith(false);
  const html = await page(siteId);
  expect(html).toContain('aria-label="Edit question P01"');
  expect(html).not.toContain("<textarea id=\"text-");
  expect(html).toMatch(/<details class="[^"]*"><summary[^>]*><h2[^>]*>Question bank: 1</);
  expect(html).toContain("what it costs");
  expect(html).toContain("Then: audit zero.");
});

it("after the approval the map leads and the list is folded; a measured site is not told of an audit to come", async () => {
  const { siteId, setId } = await siteWith(true);
  const html = await page(siteId);
  expect(html.indexOf("the map")).toBeLessThan(html.indexOf("Questions we ask: 1"));
  expect(html).not.toMatch(/<details[^>]* open/);
  await db.insert(run).values({ siteId, kind: "point_zero", status: "done", questionSetId: setId });
  await db.insert(questionSet).values({ siteId, version: 2 });
  const measured = await page(siteId);
  expect(measured).toContain("Then: the next measurement asks them.");
  expect(measured).not.toContain("what it costs");
});

it("counts every phrase with a known number of searches, and says that the table lists only five of them", async () => {
  const { siteId } = await siteWith(false);
  const months = Array.from({ length: 6 }, (_, i) => ({ year: 2026, month: i + 1, volume: 10 }));
  await db.insert(phrase).values(Array.from({ length: 7 }, (_, i) => ({ siteId, country: "PL", language: "pl", text: `fraza ${i}`, origin: "ranked" as const, months, readAt: new Date() })));
  const html = await page(siteId);
  expect(html).toContain("What customers search for, phrases: 7");
  expect(html).toContain("The table lists the 5 most searched.");
  expect(html.match(/>fraza \d</g)).toHaveLength(5);
});
