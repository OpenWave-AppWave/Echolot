import { randomUUID } from "node:crypto";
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
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams(), notFound: () => null }));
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
/** `isMapped`: the questions were held against something, so there is a map. */
async function page(siteId: string, search: Record<string, string> = {}, isMapped = false) {
  const map: Parameters<typeof Questions>[0]["map"] = (_topics, frame) => {
    const { head, step, tabs, other, end } = frame(isMapped);
    return createElement("div", null, isMapped ? "the conclusion of the map" : head, step, tabs, other || "the map", end);
  };
  const node: ReactNode = await Questions({ id: siteId, search, nextStep: "next step", quietStep: "quiet step", map, startAudit: async () => ({ ok: true }), estimate: "what it costs" });
  return renderToStaticMarkup(createElement(NextIntlClientProvider, about as unknown as Parameters<typeof NextIntlClientProvider>[0], node));
}
const current = (html: string) => /aria-current="page"[^>]*>([^<]*)/.exec(html)?.[1];

it("a draft is a list to check: the controls of a row and the bank are folded, and the cost stands under the approval", async () => {
  const { siteId } = await siteWith(false);
  const html = await page(siteId);
  expect(html).toContain('aria-label="Edit question P01"');
  expect(html).not.toContain("<textarea id=\"text-");
  expect(html).toMatch(/<details class="[^"]*"><summary[^>]*><h2[^>]*>Question bank: 1</);
  expect(html).toContain("what it costs");
  expect(html).toContain("Then: audit zero.");
});

it("opens on the set until point zero is measured, then on the map, and on the set again while a new version waits", async () => {
  const { siteId, setId } = await siteWith(true);
  const before = await page(siteId);
  expect(current(before)).toBe("Measured set");
  expect(before).toMatch(/data-testid="conclusion">Version 1: approved/);
  // The way on stands under the conclusion, before the parts.
  expect(before.indexOf("next step")).toBeLessThan(before.indexOf("Question map"));
  expect(before).toContain("Gdzie naprawić ekspres?");
  expect(before).not.toContain("the map");

  await db.insert(run).values({ siteId, kind: "point_zero", status: "done", questionSetId: setId });
  const measured = await page(siteId, {}, true);
  expect(current(measured)).toBe("Question map");
  expect(measured).toMatch(/the map.*quiet step/);
  expect(measured).not.toContain("next step");
  // One that is under way has no map yet.
  expect(current(await page(siteId))).toBe("Measured set");

  await db.insert(questionSet).values({ siteId, version: 2 });
  const draft = await page(siteId, {}, true);
  expect(current(draft)).toBe("Measured set");
  expect(draft).toContain("Then: the next measurement asks them.");
  expect(draft).not.toContain("what it costs");
});

it("a link to a sheet opens the part it belongs to, and an unknown part is as if it was not asked for", async () => {
  const { siteId } = await siteWith(true);
  expect(current(await page(siteId, { topic: randomUUID() }))).toBe("Question map");
  expect(current(await page(siteId, { figure: "answers_vacant" }))).toBe("Question map");
  expect(current(await page(siteId, { figure: "phrase_demand" }))).toBe("Question bank");
  expect(current(await page(siteId, { part: "nonsense" }))).toBe("Measured set");
});

it("the bank has everything that is not in the set: its list, the services by demand and another collecting", async () => {
  const { siteId } = await siteWith(true);
  const html = await page(siteId, { part: "bank" });
  for (const said of ['data-testid="bank"', "Questions from customers", "Which service to put first, services: 1", "Collect questions again"]) expect(html, said).toContain(said);
  expect(html).not.toContain('data-testid="approved"');
  // Where a question comes from is one press away, not under every line.
  expect(html).toMatch(/<details[^>]*><summary[^>]*><span lang="pl">Gdzie naprawić ekspres\?<\/span><\/summary><p[^>]*>Google phrase: /);
});

it("counts every phrase with a known number of searches, and says that the table lists only five of them", async () => {
  const { siteId } = await siteWith(false);
  const months = Array.from({ length: 6 }, (_, i) => ({ year: 2026, month: i + 1, volume: 10 }));
  await db.insert(phrase).values(Array.from({ length: 7 }, (_, i) => ({ siteId, country: "PL", language: "pl", text: `fraza ${i}`, origin: "ranked" as const, months, readAt: new Date() })));
  const html = await page(siteId, { part: "bank" });
  expect(html).toContain("What customers search for, phrases: 7");
  expect(html).toContain("The table lists the 5 most searched.");
  expect(html.match(/>fraza \d</g)).toHaveLength(5);
});
