import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import pl from "../../../../messages/pl.json";
import { db } from "@/platform/db/client";
import { botHit, logDay, logSource, page, run, siteProbe } from "@/platform/db/schema";
import { newSite } from "@/test/sites";
import { BotTraffic } from "./bot-traffic";
import { LogsCard } from "./logs-card";

const about = { locale: "pl", messages: pl, timeZone: "UTC" } as const;
vi.mock("next-intl/server", () => ({ getTranslations: async (namespace?: "botLogs") => createTranslator({ ...about, namespace }), getFormatter: async () => createFormatter(about) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), unstable_rethrow: () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/platform/auth/session", () => ({ requireMember: async () => ({}), requireAdmin: async () => ({}), signedIn: () => ({}) }));
beforeEach(() => void vi.stubEnv("BETTER_AUTH_URL", "https://echolot.example.com"));
afterAll(() => db.$client.end());

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR);
const site = (values: Parameters<typeof newSite>[1] = {}) => newSite(`karta-${crypto.randomUUID().slice(0, 8)}.example`, { timeZone: "UTC", ...values });
const drawn = async (screen: React.ReactNode) => {
  const stream = await renderToReadableStream(createElement(NextIntlClientProvider, about as unknown as Parameters<typeof NextIntlClientProvider>[0], screen));
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<!--.*?-->/g, "");
};
const card = async (siteId: string, admin = true) => drawn(await LogsCard({ siteId, admin }));
/** What stands on the screen before anything is opened. */
const atOnce = (html: string) => html.replace(/(<\/summary>)[^]*?<\/details>/g, "$1").replace(/<(script|template)[^]*?<\/\1>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const sends = (siteId: string, values: Partial<typeof logSource.$inferInsert>) => db.insert(logSource).values({ siteId, kind: "server", tokenHash: crypto.randomUUID(), writtenAt: ago(0), ...values });

it("[F9.3] without logs the card is short, proposes one way and closes the others", async () => {
  const { id } = await site();
  const html = await card(id);
  const text = atOnce(html);
  expect(text).toContain(pl.botLogs.card.proposed.server);
  for (const way of ["app", "upload"] as const) {
    expect(text).not.toContain(pl.botLogs.card.proposed[way]);
    expect(html).toContain(pl.botLogs.card.proposed[way]);
  }
  expect(html).not.toMatch(/<details[^>]* open/);
  expect(text.split(" ").length).toBeLessThanOrEqual(150);
  // Nothing sends, so there is nothing to test.
  expect(html).not.toContain(pl.botLogs.test.title);
});

it("[F9.3] the way follows the kind of website and the host that answered last", async () => {
  const { id } = await site({ platform: "wordpress" });
  expect(atOnce(await card(id))).toContain(pl.botLogs.card.proposed.wordpress);
  const [[{ id: runId }], [{ id: pageId }]] = await Promise.all([db.insert(run).values({ siteId: id, kind: "point_zero", status: "done", finishedAt: new Date() }).returning(), db.insert(page).values({ siteId: id, address: "/", kind: "home" }).returning()]);
  await db.insert(siteProbe).values({ siteId: id, runId, pageId, kind: "page", address: "/", statusCode: 200, facts: { headers: { server: "Vercel" } }, at: new Date() });
  expect(atOnce(await card(id))).toContain(pl.botLogs.card.proposed.app);
});

it("[F9.3] a sender waits, works or is silent since a time, and none of it is a zero", async () => {
  const waiting = await site();
  await sends(waiting.id, {});
  expect(atOnce(await card(waiting.id))).toContain(pl.botLogs.card.states.waiting);

  const working = await site();
  await sends(working.id, { heartbeatAt: ago(0), clockAheadAt: ago(1), limitedAt: ago(2) });
  const traffic = async (siteId: string) => atOnce(await drawn(await BotTraffic({ siteId })));
  expect(await traffic(working.id)).toContain(pl.botLogs.connectedNoDay);
  expect(atOnce(await card(working.id))).toMatch(/Działa Połączone\. Nie ma jeszcze dnia z danymi\. Zegar serwera spieszy się .+ dzień osiągnął swój limit\./);
  await db.insert(logDay).values({ siteId: working.id, day: new Date().toISOString().slice(0, 10), receivedAt: new Date() });
  await db.insert(botHit).values({ siteId: working.id, hash: "a", at: ago(2), bot: "GPTBot", kind: "page", method: "GET", path: "/", status: 200, userAgent: "GPTBot/1.4", source: "server", verdict: "verified" });
  expect(atOnce(await card(working.id))).toContain("Ostatni GPTBot: 2 godziny temu.");

  const silent = await site();
  await sends(silent.id, { heartbeatAt: ago(5) });
  for (const text of [atOnce(await card(silent.id)), await traffic(silent.id)]) expect(text).toMatch(/Brak danych z serwera albo aplikacji od \d/);
  const quiet = await card(silent.id);
  expect(atOnce(quiet)).toContain(pl.botLogs.card.states.silent);
  expect(atOnce(quiet)).toContain(pl.botLogs.check.server);
  expect(quiet).not.toContain(pl.botLogs.live.heartbeat);

  const stale = await site();
  await sends(stale.id, { heartbeatAt: ago(0), writtenAt: ago(120) });
  expect(atOnce(await card(stale.id))).toContain(pl.botLogs.card.states.stale);
  expect(await traffic(stale.id)).toContain("ostatni zapis w logu");
});

it("[F9.3] what holds for every way is said once, also to a member who is no admin", async () => {
  const { id } = await site({ platform: "wordpress" });
  for (const admin of [true, false]) {
    const html = await card(id, admin);
    expect(html.split(pl.botLogs.live.about)).toHaveLength(2);
    expect(html.split(pl.botLogs.live.forAdmin)).toHaveLength(admin ? 1 : 2);
  }
});

it("[X.6] the test says that it waits, what arrived, or what did not", async () => {
  const { id } = await site();
  await sends(id, { heartbeatAt: ago(0) });
  expect(atOnce(await card(id))).toContain(pl.botLogs.test.start);
  await db.update(logSource).set({ testStartedAt: ago(0) });
  const waits = await card(id);
  expect(waits).toContain("Czekamy od");
  expect(atOnce(waits)).not.toContain(pl.botLogs.test.start);
  await db.update(logSource).set({ testStartedAt: ago(1) });
  expect(atOnce(await card(id))).toContain(pl.botLogs.test.missing.nothing);
  // An old failure is no news.
  await db.update(logSource).set({ testStartedAt: ago(30) });
  expect(atOnce(await card(id))).not.toContain(pl.botLogs.test.missing.nothing);
  // Nor may a sender that has fallen silent since be said to work.
  await db.update(logSource).set({ testStartedAt: ago(6), heartbeatAt: ago(5) });
  expect(atOnce(await card(id))).not.toContain(pl.botLogs.test.missing.nothing);
  // A refusal is an arrival, not an opening.
  await db.update(logSource).set({ testStartedAt: ago(0), heartbeatAt: ago(0) });
  await db.insert(botHit).values({ siteId: id, hash: "t", at: new Date(), bot: "ChatGPT-User", kind: "page", method: "GET", path: "/", status: 403, userAgent: "ChatGPT-User/1.0", source: "server", verdict: "verified", isTest: true });
  expect(atOnce(await card(id))).toContain("ChatGPT dostał odpowiedź 403");
});
