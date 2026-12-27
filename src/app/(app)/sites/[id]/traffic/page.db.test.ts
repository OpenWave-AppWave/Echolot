import { and, eq } from "drizzle-orm";
import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../../../messages/en.json";
import { BingTraffic } from "@/features/bing";
import { addDays, dayIn } from "@/lib/days";
import { db } from "@/platform/db/client";
import { analyticsRow, botHit, googleSource, logDay, logSource, page, pageInspection, searchRow, site, siteSource } from "@/platform/db/schema";
import { newMember, newSite } from "@/test/sites";
import TrafficPage from "./page";

const ZONE = "Europe/Warsaw";
const about = { locale: "en", messages: en, timeZone: ZONE } as const;
vi.mock("next-intl/server", () => ({ getTranslations: async (namespace?: "nav") => createTranslator({ ...about, namespace }), getFormatter: async () => createFormatter(about), getLocale: async () => "en" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams(), unstable_rethrow: () => {}, redirect: (to: string) => { throw new Error(to); }, notFound: () => { throw new Error("not found"); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/platform/auth/session", () => ({ requireMember: async () => ({ user: { id: "member", role: "admin", reduceMotion: false } }) }));
vi.mock("@/platform/shell/address-sheet", () => ({ AddressSheet: ({ title, back, children }: { title: ReactNode; back: string; children: ReactNode }) => createElement("dialog", { "data-back": back }, title, children) }));
vi.mock("@/features/bing", async (original) => {
  const all = await original<typeof import("@/features/bing")>();
  return { ...all, BingTraffic: vi.fn(all.BingTraffic) };
});
beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

async function html(id: string, search: Record<string, string> = {}) {
  const screen = await TrafficPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve(search) });
  const stream = await renderToReadableStream(createElement(NextIntlClientProvider, about as unknown as Parameters<typeof NextIntlClientProvider>[0], screen));
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<!--.*?-->/g, "").replace(/&#x27;/g, "'");
}
const words = (part: string) => part.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
/** The conclusion, the figures and the picture; and the part that stands open under the tabs. */
const view = async (id: string, search?: Record<string, string>) => {
  const all = await html(id, search);
  const [first, rest] = all.slice(all.indexOf('data-testid="traffic-first"')).split(`<nav aria-label="${en.traffic.parts}"`);
  const [tabs, part] = [rest.slice(0, rest.indexOf("</nav>")), rest.slice(rest.indexOf("</nav>"))];
  const figure = (label: string) => words(first.match(new RegExp(`role="group" aria-label="${label}"[^]*?(?=role="group"|data-testid|$)`))?.[0].replace(/^[^>]*>/, "").replace(/<[^>]*$/, "") ?? "none");
  return { all, first, part, open: words(tabs.match(/aria-current="page"[^>]*>[^<]*/)?.[0] ?? "").replace(/^.*>/, ""), conclusion: words(first.match(/data-testid="conclusion">.*?<\/h2>/)![0].slice(25)), ai: figure(en.traffic.fromAiShort), clicks: figure(en.traffic.clicksShort), opened: figure(en.traffic.opened), picture: first.match(/data-testid="traffic-picture">.*?<h2[^>]*>(.*?)<\/h2>/)?.[1] };
};

const ago = (days: number) => addDays(dayIn(new Date(), ZONE), -days);
const newOne = () => newSite("example.com", { confirmedAt: new Date(), timeZone: ZONE });
/** A source of Google, connected and read until yesterday. */
async function connected(siteId: string, kind: "gsc" | "ga4", keyEvents: string[] = []) {
  await db.insert(siteSource).values({ siteId, kind, state: "connected" });
  const property = kind === "gsc" ? "sc-domain:example.com" : "properties/111";
  await db.insert(googleSource).values({ siteId, kind, property, dataProperty: property, timeZone: ZONE, dataUntil: ago(1), confirmedAt: new Date(), confirmedBy: await newMember(), sync: { history: true, keyEvents } });
}
const sessions = (siteId: string, day: string, all: number, ai: number) => db.insert(analyticsRow).values([{ siteId, day, report: "all" as const, sessions: all }, ...(ai ? [{ siteId, day, report: "ai" as const, source: "chatgpt.com", page: "/", sessions: ai }] : [])]);
const clicks = (siteId: string, day: string, count: number) => db.insert(searchRow).values({ siteId, day, scope: "all", grain: "total", keys: [], clicks: count, impressions: 900 });
async function visited(siteId: string, count: number) {
  await db.insert(logDay).values({ siteId, day: ago(1), receivedAt: new Date() });
  if (count) await db.insert(botHit).values(Array.from({ length: count }, (_, i) => ({ siteId, hash: `${i}`, at: new Date(`${ago(1)}T10:00:0${i}Z`), bot: "ChatGPT-User", kind: "page" as const, method: "GET", path: "/", status: 200, userAgent: "ChatGPT-User/1.0", source: "server" as const, verdict: "verified" as const })));
}
const state = (siteId: string, kind: "gsc" | "ga4", state: "needs_attention" | "not_connected") => db.update(siteSource).set({ state }).where(and(eq(siteSource.siteId, siteId), eq(siteSource.kind, kind)));

it("[K.2] opens with the sessions from AI of all sessions, and says when they are not known", async () => {
  const { id } = await newOne();
  expect((await view(id)).conclusion).toBe(en.traffic.fromAi.off);
  await connected(id, "ga4");
  expect((await view(id)).conclusion).toBe(en.traffic.fromAi.none);
  await sessions(id, ago(28), 40, 0);
  const never = await view(id);
  expect(never.conclusion).toBe("Google Analytics recorded no session from AI (of 40).");
  expect(words(never.first)).toContain(en.traffic.fromAi.cookies);
  await db.insert(analyticsRow).values({ siteId: id, day: ago(28), report: "ai", source: "chatgpt.com", page: "/", sessions: 3 });
  expect((await view(id)).conclusion).toBe("At least 3 of 40 sessions came from AI.");
  await db.update(analyticsRow).set({ sessions: 0 });
  expect((await view(id)).conclusion).toBe(en.traffic.fromAi.nothing);
});

it("a source that is not connected is no data with the way to connect it, never a zero", async () => {
  const { id } = await newOne();
  const none = await view(id);
  for (const [figure, name] of [[none.ai, "Google Analytics"], [none.clicks, "Google Search Console"], [none.opened, "Server logs"]]) expect(figure).toMatch(new RegExp(`— no data Connect Connect: ${name}$`));
  expect(none.first).not.toContain("traffic-days");
  expect(none.picture).toBeUndefined();
  // Its part says what it would show.
  expect(none.open).toBe("Google");
  expect(words(none.part)).toContain(en.traffic.unknown.gsc);
  expect(words((await view(id, { part: "analytics" })).part)).toContain(en.traffic.unknown.ga4);
  expect(words((await view(id, { part: "bing" })).part)).toContain(en.bing.unknown);
  expect(words((await view(id, { part: "bots" })).part)).toContain(en.botLogs.unknown);
});

it("three figures stand beside each other with their own days, and nothing is added up across sources", async () => {
  const { id } = await newOne();
  await connected(id, "ga4");
  await connected(id, "gsc");
  await sessions(id, ago(56), 100, 5);
  await sessions(id, ago(28), 1240, 34);
  await clicks(id, ago(56), 200);
  await clicks(id, ago(28), 210);
  await visited(id, 8);
  const all = await view(id);
  expect(all.ai).toBe("Sessions from AI 34 of 1,240 +580% +580% against the 28 days before");
  expect(all.clicks).toBe("Clicks from Google 210 +5% +5% against the 28 days before");
  expect(all.opened).toBe("Opened by assistants at least 8 Logs for 1 of 7 days.");
  expect(all.first).not.toMatch(/bg-(success|destructive)/);
  for (const sum of [34 + 210, 34 + 8, 210 + 8, 34 + 210 + 8]) expect(words(all.first)).not.toMatch(new RegExp(`\\b${sum}\\b`));
  // Each number has one place on the page, so that what it opens knows where to go back to.
  const ids = [...all.all.matchAll(/ id="(read-[^"]+)"/g)].map(([, one]) => one);
  expect(new Set(ids).size).toBe(ids.length);
});

it("[M.1] a week the logs hold whole is a plain number, and visits that nobody could confirm are said beside it", async () => {
  const { id } = await newOne();
  await visited(id, 8);
  await db.insert(logDay).values([2, 3, 4, 5, 6, 7].map((days) => ({ siteId: id, day: ago(days), receivedAt: new Date() })));
  const whole = await view(id);
  expect(whole.opened).toBe("Opened by assistants 8 7 days");
  expect(words(whole.first)).not.toContain(en.botLogs.doubtful);
  await db.update(botHit).set({ verdict: "unverified" });
  const doubtful = await view(id);
  expect(doubtful.opened).toContain(en.botLogs.none);
  expect(words(doubtful.first)).toContain(en.botLogs.doubtful);
});

it("[M.1] figures of a property that does not fit the website say so where they stand, once", async () => {
  const { id } = await newOne();
  await connected(id, "ga4");
  await connected(id, "gsc");
  await sessions(id, ago(28), 1240, 34);
  await clicks(id, ago(28), 210);
  const [stream, property] = [en.traffic.analytics.otherStream, en.google.mismatch.gsc].map((text) => text.replace("{address}", "example.com"));
  const fits = words((await view(id)).first);
  for (const text of [stream, property]) expect(fits).not.toContain(text);
  await db.update(googleSource).set({ facts: { matches: false } });
  const other = await view(id, { part: "analytics" });
  for (const text of [`Google Analytics: ${stream}`, `Google Search Console: ${property}`]) expect(words(other.first)).toContain(text);
  expect(other.first).toContain("bg-destructive");
  expect(words(other.all).split(stream)).toHaveLength(2);
});

it("an old number stays and one line says since when; without a number the part says why", async () => {
  const { id } = await newOne();
  await connected(id, "ga4");
  await sessions(id, ago(28), 40, 3);
  await state(id, "ga4", "needs_attention");
  const old = await view(id, { part: "analytics" });
  expect(old.ai).toMatch(/^Sessions from AI 3 of 40/);
  expect(words(old.all).split("Echolot has lost access.")).toHaveLength(2);
  expect(old.first).toContain("bg-destructive");
  await state(id, "ga4", "not_connected");
  expect(words((await view(id, { part: "analytics" })).all).split("Not connected now.")).toHaveLength(2);
  await db.delete(analyticsRow);
  await db.update(googleSource).set({ dataUntil: null });
  await state(id, "ga4", "needs_attention");
  const lost = await view(id);
  expect(lost.ai).toMatch(/— no data Fix : Google Analytics$/);
  // The only source there is needs a person, so its part stands open.
  expect(lost.open).toBe("Analytics");
  expect(words(lost.part)).toContain(en.traffic.lost);

  await db.insert(logSource).values({ siteId: id, kind: "server", tokenHash: crypto.randomUUID(), heartbeatAt: new Date(Date.now() - 5 * 3_600_000), writtenAt: new Date() });
  expect((await view(id)).opened).toMatch(/— no data Fix : Server logs$/);
  await visited(id, 2);
  const silent = await view(id, { part: "bots" });
  expect(silent.opened).toBe("Opened by assistants at least 2 Logs for 1 of 7 days.");
  expect(words(silent.all).split("No data from the server or the app since")).toHaveLength(2);
});

it("the picture is the days of sessions, else of clicks, else of visits, and days of nothing are no picture", async () => {
  const { id } = await newOne();
  await visited(id, 2);
  const bots = await view(id);
  expect([bots.picture, bots.open]).toEqual([en.traffic.opened, "AI bots"]);
  // It is drawn once.
  expect(bots.part).not.toContain(en.botLogs.byDay.live);
  await connected(id, "gsc");
  await clicks(id, ago(3), 0);
  expect((await view(id)).picture).toBe(en.traffic.opened);
  await clicks(id, ago(2), 7);
  expect((await view(id)).picture).toBe(en.traffic.clicksShort);
  await connected(id, "ga4");
  await sessions(id, ago(3), 40, 0);
  expect((await view(id)).picture).toBe(en.traffic.clicksShort);
  await sessions(id, ago(2), 40, 2);
  expect((await view(id, { part: "bots" })).picture).toBe(en.traffic.fromAiShort);
  expect((await view(id, { part: "bots" })).part).toContain(en.botLogs.byDay.live);
});

it("a figure opens the part it belongs to and leads back there; an unknown part is ignored", async () => {
  const { id } = await newOne();
  await connected(id, "gsc");
  for (const [figure, open, part] of [["ai_sessions", "Analytics", "analytics"], ["enquiries_named", "Enquiries", "enquiries"], ["pages_indexed", "Google", "google"], ["bing_clicks", "Bing and Copilot", "bing"], ["copilot_citations", "Bing and Copilot", "bing"], ["bot_errors", "AI bots", "bots"]]) {
    const one = await view(id, { figure });
    expect(one.open, figure).toBe(open);
    expect(one.all.match(/<dialog data-back="([^"]*)"/)?.[1], figure).toBe(`/sites/${id}/traffic?part=${part}`);
  }
  expect((await view(id, { part: "everything", figure: "none" })).open).toBe("Google");
});

it("the pages outside the index stand first, and those in it closed under them", async () => {
  const { id } = await newOne();
  await connected(id, "gsc");
  const pages = await db.insert(page).values(["/", "/cennik", "/oferta"].map((address) => ({ siteId: id, address, kind: "other" as const, studied: true }))).returning();
  const said = (address: string, verdict: string) => db.insert(pageInspection).values({ siteId: id, pageId: pages.find((one) => one.address === address)!.id, day: ago(1), verdict });
  await said("/", "PASS");
  await said("/oferta", "NEUTRAL");
  const index = (await view(id)).part.split('data-testid="traffic-index"')[1];
  expect(words(index)).toMatch(/\/oferta .*Request indexing in Search Console Not indexed .*\/cennik Not checked Indexed \(1\) .*\/ Checked .* Indexed/);
  expect(index.indexOf("<details")).toBeGreaterThan(index.indexOf("Not checked"));
});

it("a part that cannot be read says so in its place, and the rest of the page stays", async () => {
  const { id } = await newOne();
  await visited(id, 2);
  const said = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(BingTraffic).mockRejectedValueOnce(new Error("no answer"));
  const broken = await view(id, { part: "bing" });
  expect(broken.part).toContain('role="alert"');
  expect(broken.opened).toBe("Opened by assistants at least 2 Logs for 1 of 7 days.");
  expect(said).toHaveBeenCalledWith("part bing of the traffic page not read (Error)");
  said.mockRestore();
});
