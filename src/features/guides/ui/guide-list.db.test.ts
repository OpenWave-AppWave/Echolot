import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import { db } from "@/platform/db/client";
import { bingSource, site, siteSource } from "@/platform/db/schema";
import { newSite } from "@/test/sites";
import { factsOf } from "../state";
import { GuideList } from "./guide-list";

const about = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
vi.mock("next-intl/server", () => ({ getTranslations: async (namespace?: "guides") => createTranslator({ ...about, namespace }), getFormatter: async () => createFormatter(about), getLocale: async () => "en" }));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

it("[U.14] says how many tutorials are done, and puts those last", async () => {
  const { id } = await newSite("example.com");
  await db.insert(siteSource).values([{ siteId: id, kind: "gsc", state: "connected" }, { siteId: id, kind: "bing", state: "needs_attention" }]);
  await db.insert(bingSource).values({ siteId: id, siteUrl: "https://example.com/" });
  const page = createElement(NextIntlClientProvider, about as unknown as Parameters<typeof NextIntlClientProvider>[0], await GuideList({ siteId: id, facts: await factsOf(id, false), admin: false }));
  const stream = await renderToReadableStream(page);
  await stream.allReady;
  const html = (await new Response(stream).text()).replace(/<!--.*?-->/g, "");
  const rows = [...html.matchAll(/<li [^>]*data-testid="guide-row-(\w+)".*?<\/li>/g)];
  expect(html).toContain(`1 of ${rows.length} done.`);
  expect(rows.at(-1)![1]).toBe("search_console");
  expect(rows.at(-1)![0]).toContain("Connected");
  // One that stopped working is not done, and says so instead of its minutes.
  expect(rows.find(([, key]) => key === "bing")![0]).toContain(en.guides.state.lost);
  expect(rows.find(([, key]) => key === "analytics")![0]).toMatch(/\d+ min/);
});
