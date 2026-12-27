import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../../../messages/en.json";
import { db } from "@/platform/db/client";
import { bingSource, googleSource, indexNow, logDay, logSource, run, site, siteSource, type SourceKind } from "@/platform/db/schema";
import { newMember, newSite } from "@/test/sites";
import ConnectPage from "./page";

const about = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
const { member } = vi.hoisted(() => ({ member: { id: "member", role: "admin", reduceMotion: false } }));
vi.mock("next-intl/server", () => ({ getTranslations: async (namespace?: "nav") => createTranslator({ ...about, namespace }), getFormatter: async () => createFormatter(about), getLocale: async () => "en" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams(), unstable_rethrow: () => {}, redirect: (to: string) => { throw new Error(to); }, notFound: () => { throw new Error("not found"); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/platform/auth/session", () => ({ requireMember: async () => ({ user: member }), requireAdmin: async () => ({}), signedIn: () => ({}) }));
beforeEach(async () => {
  vi.stubEnv("BETTER_AUTH_URL", "https://echolot.example.com");
  member.role = "admin";
  await db.delete(site);
});
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

async function html(id: string, search: Record<string, string> = {}) {
  const stream = await renderToReadableStream(createElement(NextIntlClientProvider, about as unknown as Parameters<typeof NextIntlClientProvider>[0], await ConnectPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve(search) })));
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<!--.*?-->/g, "").replace(/&#x27;/g, "'");
}
const words = (part: string) => part.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const conclusion = (page: string) => page.match(/data-testid="conclusion">([^<]*)/)?.[1];
/** The line of a source, without its card. */
const line = (page: string, kind: string) => words(page.split(`data-testid="source-${kind}">`)[1].split(/<div class="[^"]*" data-testid="source-|<\/summary>/)[0]);
const open = (page: string) => [...page.matchAll(/<li id="(\w+)"[^>]*><details([^>]*)/g)].flatMap(([, id, rest]) => (/ open=/.test(rest) ? [id] : []));

/** A site whose setting up is over. */
async function ready() {
  const { id } = await newSite("example.com", { confirmedAt: new Date(), confirmedBy: await newMember() });
  await db.insert(run).values({ siteId: id, kind: "point_zero", status: "done", finishedAt: new Date() });
  return id;
}
async function source(siteId: string, kind: SourceKind, state: "connected" | "needs_attention" | "skipped") {
  await db.insert(siteSource).values({ siteId, kind, state });
  if (kind === "gsc" && state === "connected") await db.insert(googleSource).values({ siteId, kind, property: "sc-domain:example.com", confirmedAt: new Date() });
}
const sender = (siteId: string, hoursAgo: number | null) => db.insert(logSource).values({ siteId, kind: "server", tokenHash: crypto.randomUUID(), writtenAt: new Date(), heartbeatAt: hoursAgo === null ? null : new Date(Date.now() - hoursAgo * 3_600_000) });

it("says how many of the four sources are connected, one line to each, all closed while nothing is broken", async () => {
  const id = await ready();
  const none = await html(id);
  expect(conclusion(none)).toBe("0 of 4 sources connected.");
  for (const [kind, name] of Object.entries(en.connections.name)) expect(line(none, kind)).toBe(`${name} ${en.connections.about[kind as "gsc"]} Not connected Connect`);
  expect(open(none)).toEqual([]);
  // Not a source, so it is not counted.
  await db.insert(indexNow).values({ siteId: id, key: "a".repeat(32), enabledAt: new Date(), checkedAt: new Date() });
  await source(id, "gsc", "connected");
  await sender(id, 0);
  const two = await html(id);
  expect(conclusion(two)).toBe("2 of 4 sources connected.");
  expect(line(two, "gsc")).toMatch(/Connected$/);
  expect(line(two, "logs")).toMatch(/Connected$/);
  expect(line(two, "ga4")).toMatch(/Not connected Connect$/);
});

it("the count is the number of lines that say connected: a silent sender and a lost access are not among them", async () => {
  const id = await ready();
  await source(id, "gsc", "connected");
  await source(id, "ga4", "skipped");
  await source(id, "bing", "needs_attention");
  await sender(id, 5);
  const page = await html(id);
  expect(conclusion(page)).toBe("1 of 4 sources connected.");
  expect(line(page, "ga4")).toMatch(/Skipped Connect$/);
  expect(line(page, "bing")).toMatch(/Needs fixing Fix$/);
  expect(line(page, "logs")).toMatch(/Needs fixing Fix$/);
  // The first one that needs a person stands open, unless another is asked for.
  expect(open(page)).toEqual(["bing"]);
  expect(open(await html(id, { open: "logs" }))).toEqual(["logs"]);
  expect(open(await html(id, { others: "open" }))).toEqual(["logs"]);
  expect(open(await html(id, { google: "denied" }))).toEqual(["google"]);
  expect(open(await html(id, { open: "nothing" }))).toEqual(["bing"]);
});

it("[M.1] a source connected to a property of another address needs fixing and is not counted as connected", async () => {
  const id = await ready();
  await source(id, "gsc", "connected");
  await source(id, "ga4", "connected");
  await db.insert(googleSource).values({ siteId: id, kind: "ga4", property: "properties/111", confirmedAt: new Date(), facts: { matches: false } });
  const other = await html(id);
  expect(conclusion(other)).toBe("1 of 4 sources connected.");
  expect(line(other, "gsc")).toMatch(/Connected$/);
  expect(line(other, "ga4")).toMatch(/Needs fixing Fix$/);
  expect(open(other)).toEqual(["google"]);
  await db.update(googleSource).set({ facts: { matches: true } });
  await source(id, "bing", "connected");
  await db.insert(bingSource).values({ siteId: id, siteUrl: "https://www.example.com/", sealedKey: "x", confirmedAt: new Date() });
  const bing = await html(id);
  expect(conclusion(bing)).toBe("2 of 4 sources connected.");
  expect(line(bing, "bing")).toMatch(/Needs fixing Fix$/);
  expect(open(bing)).toEqual(["bing"]);
});

it("logs given as files, and a sender that has not called, are said as they are and not as connected", async () => {
  const id = await ready();
  await db.insert(logDay).values({ siteId: id, day: "2026-12-20", receivedAt: new Date() });
  expect(line(await html(id), "logs")).toMatch(/Logs added Connect$/);
  await sender(id, null);
  const waiting = await html(id);
  expect(line(waiting, "logs")).toContain(en.botLogs.card.states.waiting);
  expect(conclusion(waiting)).toBe("0 of 4 sources connected.");
});

it("what tells the search engines and stopped stands open when every source is in order", async () => {
  const id = await ready();
  await db.insert(indexNow).values({ siteId: id, key: "a".repeat(32), enabledAt: new Date(), checkedAt: new Date(), problem: "indexnow_key_refused" });
  const page = await html(id);
  expect(open(page)).toEqual(["changes"]);
  expect(words(page)).toContain(`${en.submissions.title} Needs fixing`);
});

it("only an admin is offered to connect Bing, and its card says whom to ask", async () => {
  const id = await ready();
  member.role = "member";
  const page = await html(id);
  expect(line(page, "bing")).toMatch(/Not connected$/);
  expect(words(page)).toContain(en.bing.askAdmin);
  // Any member may connect Google.
  expect(line(page, "gsc")).toMatch(/Connect$/);
});

it("while a site is set up Google is the step, and the others wait closed until one is asked for", async () => {
  const { id } = await newSite("example.com", { confirmedAt: new Date(), confirmedBy: await newMember() });
  const page = await html(id);
  expect(conclusion(page)).toBeUndefined();
  expect(page).toContain(en.google.title);
  expect(page).toMatch(/<details id="others" class/);
  const asked = await html(id, { open: "owner" });
  expect(asked).toMatch(/<details id="others" open=""/);
  expect(open(asked)).toEqual(["owner"]);
});
