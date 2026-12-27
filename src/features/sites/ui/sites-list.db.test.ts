import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import { db } from "@/platform/db/client";
import { run, runStep, site, siteOutage, siteSource } from "@/platform/db/schema";
import { newMember, newSite } from "@/test/sites";
import { SiteFlow } from "./site-flow";
import { SitesList } from "./sites-list";

const about = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
vi.mock("next-intl/server", () => ({ getTranslations: async () => createTranslator(about), getFormatter: async () => createFormatter(about) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), notFound: () => { throw new Error("not found"); } }));
vi.mock("@/platform/auth/session", () => ({ requireMember: async () => ({ user: { id: "member", role: "member" } }) }));

beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

async function html(page: ReactNode) {
  const stream = await renderToReadableStream(createElement(NextIntlClientProvider, about as unknown as Parameters<typeof NextIntlClientProvider>[0], page));
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<!--.*?-->/g, "");
}
const plain = (text: string) => text.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
/** The sentence that the list begins with. Undefined: it says none. */
const said = async () => /data-testid="conclusion">(.*?)<\/h2>/.exec(await html(await SitesList()))?.[1];

/** A site whose worker is alive, confirmed and measured unless said otherwise. */
async function listed(host: string, { isConfirmed = true, zero = "done" as "done" | "running" | null } = {}) {
  const { id } = await newSite(host, { workerSeenAt: new Date(), ...(isConfirmed && { confirmedAt: new Date(), confirmedBy: await newMember() }) });
  if (!zero) return { id };
  const [{ id: runId }] = await db.insert(run).values({ siteId: id, kind: "point_zero", status: zero, startedAt: new Date() }).returning();
  await db.insert(runStep).values({ runId, position: 0, key: "read_home", status: zero, done: 1, total: 2, startedAt: new Date() });
  return { id };
}

it("says that collecting works only when every site is added, measured and needs nobody", async () => {
  expect(await said()).toBeUndefined();
  await listed("example.com");
  expect(await said()).toBe("Data collection works on all websites.");

  const { id: again } = await listed("again.example");
  await db.insert(run).values({ siteId: again, kind: "cycle", status: "running", startedAt: new Date() });
  expect(await said(), "a measurement is under way").toBeUndefined();
  await db.delete(run);
  expect(await said()).toBe("2 websites have no data yet.");
  await db.delete(site);

  for (const [host, given, sentence] of [
    ["unconfirmed.example", { isConfirmed: false, zero: null }, "1 website waits to be set up."],
    ["running.example", { zero: "running" }, "1 website has no data yet."],
    ["empty.example", { zero: null }, "1 website has no data yet."],
  ] as const) {
    await listed("example.com");
    await listed(host, given);
    expect(await said(), host).toBe(sentence);
    await db.delete(site);
  }
});

it("[E.8] claims nothing about a website that is down: it speaks of collecting only", async () => {
  const { id } = await listed("example.com");
  await db.insert(siteOutage).values({ siteId: id, agent: "browser", since: new Date(), confirmedAt: new Date() });
  expect(await said()).toBe("Data collection works on all websites.");
});

it("counts first the sites that need a person, and the list still names every site", async () => {
  await listed("example.com");
  await listed("unconfirmed.example", { isConfirmed: false, zero: null });
  const { id } = await listed("broken.example");
  await db.insert(siteSource).values({ siteId: id, kind: "gsc", state: "needs_attention", lastErrorCode: "access_refused" });
  expect(await said()).toBe("1 website needs attention.");
  const text = plain(await html(await SitesList()));
  for (const name of ["example.com", "unconfirmed.example", "broken.example", en.addSite.unfinished, "Needs you"]) expect(text).toContain(name);
});

it("the page of the data says how many sources work, and its map still has every row", async () => {
  const { id } = await listed("example.com");
  await db.insert(siteSource).values([
    { siteId: id, kind: "gsc", state: "connected", lastSuccessAt: new Date() },
    { siteId: id, kind: "bing", state: "needs_attention", lastErrorCode: "key_refused" },
    // Connected, and nothing has come from it yet: that is no source that works.
    { siteId: id, kind: "ga4", state: "connected" },
    { siteId: id, kind: "logs", state: "not_connected" },
  ]);
  const page = await html(await SiteFlow({ id, estimate: () => null, leadsOn: true }));
  expect(plain(page.split('data-testid="sources-said">')[1].split("</p>")[0])).toBe("2 of 5 sources work. 1 source needs you.");
  const map = plain(page.split("</p>").slice(1).join("</p>"));
  for (const key of ["site", "gsc", "bing", "ga4", "logs"] as const) expect(map).toContain(en.runs.map.sources[key].name);
  expect(map).toContain(en.runs.map.work.collect.name);
  for (const key of ["index", "fetch", "understanding", "citation", "effect"] as const) expect(map).toContain(en.runs.map.results[key].name);
  // Elsewhere the page says it above the map already.
  expect(await html(await SiteFlow({ id, estimate: () => null }))).not.toContain("sources-said");
});
