import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import { db } from "@/platform/db/client";
import { analyticsRow, googleSource, siteSource } from "@/platform/db/schema";
import { newMember, newSite } from "@/test/sites";
import { EnquiriesRow } from "./enquiries-figure";

const about = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
vi.mock("next-intl/server", () => ({ getTranslations: async (namespace?: "traffic") => createTranslator({ ...about, namespace }), getFormatter: async () => createFormatter(about) }));
afterAll(() => db.$client.end());

const shown = async (siteId: string) => renderToStaticMarkup(createElement(NextIntlClientProvider, about as unknown as Parameters<typeof NextIntlClientProvider>[0], await EnquiriesRow({ siteId, hasPrevious: true })));

it("shows the 28 days its sheet counts beside the 28 before, and nothing where enquiries are not counted", async () => {
  const { id } = await newSite(`enquiries-${crypto.randomUUID().slice(0, 8)}.example`);
  expect(await shown(id)).toBe("");
  await db.insert(siteSource).values({ siteId: id, kind: "ga4", state: "connected" });
  await db.insert(googleSource).values({ siteId: id, kind: "ga4", property: "properties/111", dataProperty: "properties/111", timeZone: "Europe/Warsaw", dataUntil: "2026-12-20", confirmedAt: new Date(), confirmedBy: await newMember(), sync: { history: true, keyEvents: ["generate_lead"] } });
  const enquiry = (day: string, keyEvents: number) => db.insert(analyticsRow).values({ siteId: id, day, report: "key_event", source: "google", medium: "organic", event: "generate_lead", keyEvents });
  const stored = (day: string) => db.insert(analyticsRow).values({ siteId: id, day, report: "all", sessions: 10 });
  // The days begin inside the 28, so they are not all there.
  await stored("2026-12-01");
  expect(await shown(id)).toBe("");
  await stored("2026-11-10");
  // The first day of the window and the last one before it.
  await enquiry("2026-11-23", 4);
  await enquiry("2026-11-22", 9);
  const alone = await shown(id);
  expect(alone).toContain("Enquiries from search and AI");
  expect(alone).toMatch(/>4 enquiries</);
  expect(alone).toContain("No data for the 28 days before. Data until Dec 20, 2026.");
  await stored("2026-10-20");
  expect(await shown(id)).toContain("28 days before: 9 enquiries.");
  expect(alone).toContain(`href="/sites/${id}/traffic?figure=enquiries"`);
});
