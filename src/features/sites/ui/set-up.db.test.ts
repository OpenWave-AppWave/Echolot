import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import { db } from "@/platform/db/client";
import { run, site, siteProposal } from "@/platform/db/schema";
import { newSite } from "@/test/sites";
import { ProfileStep } from "./set-up";

const about = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
vi.mock("next-intl/server", () => ({ getTranslations: async () => createTranslator(about), getFormatter: async () => createFormatter(about), getLocale: async () => about.locale }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), notFound: () => { throw new Error("not found"); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/platform/auth/session", () => ({ requireMember: async () => ({ user: { id: "member" } }) }));
beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

/** A new site whose website was read, with what was made out of it. */
async function read(proposed: { brand: string | null; country: string | null; language?: string }) {
  const { id: siteId } = await newSite("example.com", { brand: null, country: null, language: null });
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "recognition", status: "done", finishedAt: new Date() }).returning();
  const profile = { language: "pl", ...proposed, fullName: null, variants: [], businessType: null, city: null, cityEnglish: null, otherCities: [], services: ["Logo", "Strony"], voice: null, gender: null };
  await db.insert(siteProposal).values([{ siteId, runId, field: "profile", value: profile, at: new Date() }, { siteId, runId, field: "domain_age", value: { created: "2020-05-04" }, at: new Date() }]);
  const screen = await ProfileStep({ id: siteId, nextStep: null });
  const stream = await renderToReadableStream(createElement(NextIntlClientProvider, about as unknown as Parameters<typeof NextIntlClientProvider>[0], screen));
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<!--.*?-->/g, "");
}
/** The opening tag of the closed part with this name. */
const part = (text: string, name: string) => new RegExp(`<details[^>]*>(?=<summary[^>]*><h2[^>]*>${name}<)`).exec(text)?.[0];
const button = (text: string) => /<button[^>]*type="submit"[^>]*>(?:<[^>]*>)*([^<]+)/.exec(text)?.[1];

it("a full profile is a list to check with one button, and the fields and what was read are closed", async () => {
  const text = await read({ brand: "Pracownia Przykład", country: "PL" });
  expect(text).toMatch(/<dd[^>]*>Pracownia Przykład<\/dd>[^]*<dd[^>]*>Logo, Strony<\/dd>[^]*<dd[^>]*>Poland<\/dd>/);
  expect(part(text, en.profile.fix)).not.toContain("open");
  expect(part(text, en.reading.title)).not.toContain("open");
  expect(button(text)).toBe(en.profile.allRight);
  // What did not go as it should stands outside the closed part.
  expect(text).toContain(en.reading.noCity);
  expect(text.indexOf('data-testid="reading-notes"')).toBeLessThan(text.indexOf(`>${en.reading.title}<`));
});

it("with a required value missing the fields are open and nobody can say that all is right", async () => {
  const text = await read({ brand: null, country: null });
  expect(text).toMatch(new RegExp(`${en.profile.brand}</dt><dd[^>]*>${en.profile.unknown}</dd>`));
  expect(part(text, en.profile.fix)).toContain("open");
  expect(button(text)).toBe(en.profile.confirm);
});

it("a country and a language that no list has count as missing", async () => {
  const text = await read({ brand: "Pracownia Przykład", country: "UK", language: "pol" });
  expect(part(text, en.profile.fix)).toContain("open");
  expect(button(text)).toBe(en.profile.confirm);
});
