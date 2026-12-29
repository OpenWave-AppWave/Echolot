import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import { db } from "@/platform/db/client";
import { changeSubmission, firm, page, run, runPlan, site, siteChange, siteOutage } from "@/platform/db/schema";
import { newMember, newSite } from "@/test/sites";
import { markChangesAction } from "../actions/mark";
import { rhythmAction } from "../actions/rhythm";
import { ChangesAndAlerts, ComparisonYes, Rhythm, SinceVisit } from "..";
import { changesNow } from "./changes-read";

const about = { locale: "en", messages: en, timeZone: "UTC" } as const;
const DEPS = { compare: async () => ({ state: "unread" as const }) };
const { signedIn, stored } = vi.hoisted(() => ({ signedIn: { id: "", role: "member" }, stored: { alerts: [] as object[], since: { since: null as Date | null, lines: [] as object[] } } }));
vi.mock("next-intl/server", () => ({ getTranslations: async (namespace?: "changes") => createTranslator({ ...about, namespace }), getFormatter: async () => createFormatter(about) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/", notFound: () => { throw new Error("not found"); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/platform/auth/session", () => ({ requireMember: async () => ({ user: signedIn }), requireAdmin: async () => { if (signedIn.role !== "admin") throw new Error("not an admin"); return { user: signedIn }; } }));
vi.mock("@/components/toast", () => ({ useToast: () => () => {} }));
// What they say is tested beside them; here it is only shown.
vi.mock("../alerts", async (original) => ({ ...(await original<typeof import("../alerts")>()), alertsOf: async () => stored.alerts }));
vi.mock("../visits", () => ({ sinceOf: async () => stored.since, markVisit: async () => {} }));

beforeEach(async () => {
  await db.delete(site);
  Object.assign(signedIn, { id: await newMember(), role: "member" });
  Object.assign(stored, { alerts: [], since: { since: null, lines: [] } });
});
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

async function html(screen: ReactNode) {
  const stream = await renderToReadableStream(createElement(NextIntlClientProvider, about as unknown as Parameters<typeof NextIntlClientProvider>[0], screen));
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<!--.*?-->/g, "");
}
const plain = (text: string) => text.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const words = async (screen: ReactNode) => plain(await html(screen));
const changesPage = (siteId: string, search: Record<string, string> = {}) => words(createElement(ChangesAndAlerts, { siteId, deps: DEPS, search }));
const changesHtml = (siteId: string, search: Record<string, string> = {}) => html(createElement(ChangesAndAlerts, { siteId, deps: DEPS, search }));
/** What the page says first, and whether in green. */
const first = async (siteId: string) => {
  const [, inside] = (await changesHtml(siteId)).match(/data-testid="conclusion">(.*?)<\/h2>/)!;
  return { said: plain(inside).trim(), isGreen: inside.includes("bg-success") };
};
const minutes = (ago: number) => new Date(Date.now() - ago * 60_000);

/** A site after point zero, looked at three minutes ago. */
async function watched() {
  const { id: siteId } = await newSite("watched.example", { timeZone: "UTC", probedAt: minutes(3), probeMs: 420 });
  await db.insert(run).values({ siteId, kind: "point_zero", status: "done", createdAt: new Date("2026-12-01T10:00:00Z") });
  const [{ id: pageId }] = await db.insert(page).values({ siteId, address: "/offer", kind: "offer", studied: true }).returning();
  return { siteId, pageId };
}
const changed = async (values: Partial<typeof siteChange.$inferInsert> & { siteId: string }) => (await db.insert(siteChange).values({ at: minutes(60), field: "title", before: "Old title", after: "New title", planned: false, ...values }).returning())[0].id;
const alertOf = (changeId: string) => ({ code: "change", since: minutes(60), values: {}, href: "", changeId });

it("before point zero the page says from when the website is watched, and a stranger's address is not found", async () => {
  const { id } = await newSite("early.example");
  const seen = await changesPage(id);
  expect(seen).toContain("We watch the website once audit zero has ended.");
  expect(seen).toContain("We have not seen a change yet");
  expect(seen).not.toContain("no data");
  await expect(ChangesAndAlerts({ siteId: randomUUID(), deps: DEPS, search: {} })).rejects.toThrow("not found");
});

it("[F8.1] the line of the website follows the stored visits: well, one missed, down, nobody looking, never looked", async () => {
  const { siteId } = await watched();
  await db.insert(runPlan).values({ siteId, kind: "drift", startsAt: new Date("2099-01-04T06:00:00Z") });
  expect(await changesPage(siteId)).toMatch(/Nothing needs your attention\. The website answers in 0\.42 sec , checked .* Next check for changes: Jan 4, 6:00 AM/);
  const [{ id }] = await db.insert(siteOutage).values({ siteId, agent: "browser", since: minutes(4) }).returning();
  expect(await changesPage(siteId)).toContain("No answer at the last try");
  await db.update(siteOutage).set({ confirmedAt: minutes(1) }).where(eq(siteOutage.id, id));
  // Said once at the top; since when and why stands in its alert.
  const down = await changesPage(siteId);
  expect(down).toContain(en.changes.said.down);
  expect(down).not.toContain("The website has not answered since");
  await db.update(siteOutage).set({ second: "no_block_seen" });
  expect(await changesPage(siteId)).toContain("but from a second place the website opens");
  await db.update(siteOutage).set({ confirmedAt: null, second: null, problem: "reader_refused" });
  expect(await changesPage(siteId)).toContain("The website has not let our reader in since");
  // [S.7] The worker stopped while it was down: what was seen then is not told as the present.
  await db.update(siteOutage).set({ confirmedAt: minutes(40), problem: null });
  await db.update(site).set({ probedAt: minutes(40) });
  const late = await changesPage(siteId);
  expect(late).toMatch(/Nobody has checked whether the website answers since .* The last visit got no answer/);
  expect(late).not.toContain("The website has not answered since");
  await db.update(siteOutage).set({ until: new Date() });
  expect(await changesPage(siteId)).toMatch(/Outages that have ended \(1\) The website did not answer .* to /);
  await db.update(site).set({ probedAt: minutes(40) });
  expect(await changesPage(siteId)).toContain("Nobody has checked whether the website answers since");
  await db.update(site).set({ probedAt: null });
  expect(await changesPage(siteId)).toContain("Whether the website answers: no data");
});

it("[F9.7] opens on what waits for a decision, keeps the rest one click away and says of each change what reading it again said", async () => {
  const { siteId, pageId } = await watched();
  const open = await changed({ siteId, pageId });
  await changed({ siteId, pageId, field: "price", before: "100 pln", after: "120 pln", planned: true, markedAt: new Date(), note: "New price list", checked: { at: "", ok: false, codes: ["noindex"], stale: ["/prices"] } });
  await changed({ siteId, pageId, field: "description", planned: false, markedAt: new Date(), checked: { at: "", ok: true, codes: [], stale: [] } });
  await changed({ siteId, pageId, field: "date", before: "2026-12-01", after: "2026-12-20" });
  await changed({ siteId, pageId: null, field: "robots", before: "Allow: /", after: "Disallow: /" });
  stored.alerts = [alertOf(open), { code: "bots_refused", since: minutes(90), values: { from: "visit", status: 403, problem: "", second: "none", count: 0 }, href: `/sites/${siteId}/changes` }];
  const opened = await changesPage(siteId);
  expect(opened).toContain("The website turns bots away Status code: 403. Seen from one place.");
  expect(opened).toContain("2 alerts are waiting.");
  expect(opened).toContain("The title changed /offer");
  expect(opened).toContain("Before: Old title → Now: New title");
  expect(opened).not.toContain("The amounts changed");
  expect(opened).toContain("New title Not checked yet");
  const all = await changesPage(siteId, { view: "all" });
  // Nothing is read again after a change of robots.txt or of a date alone.
  expect(all.match(/Not checked yet/g)).toHaveLength(1);
  expect(all).toContain("The amounts changed /offer Before: 100 PLN → Now: 120 PLN Kept out of search (noindex). The old price still stands on: /prices New price list Needs a fix");
  expect(all).toContain("New price list");
  expect(all).toContain("Change checked");
  expect(all).toContain("The robots.txt file changed");
  // The question about a date alone would lead nowhere.
  expect(all).toContain("The date is new, the text is the same /offer");
  expect(all.match(/ Decide /g)).toHaveLength(2);
  await db.insert(changeSubmission).values({ siteId, pageId, channel: "indexnow", url: "https://watched.example/offer", covers: new Date(), accepted: true, sentAt: new Date() });
  expect(await changesPage(siteId, { view: "all" })).toContain("Checked and sent to search engines");
});

it("a new price that the facts do not hold is something to check, and with a real fault beside it something to fix", async () => {
  const { siteId, pageId } = await watched();
  const id = await changed({ siteId, pageId, field: "price", before: null, after: "220 pln", checked: { at: "", ok: false, codes: ["numbers_unregistered"], stale: [] } });
  const seen = await changesPage(siteId);
  expect(seen).toContain(`The new price is not among the facts ${en.register.toCheck}`);
  expect(seen).not.toContain(en.changes.wrong);
  for (const more of [{ codes: ["numbers_unregistered", "price_in_data"], stale: [] }, { codes: ["numbers_unregistered"], stale: ["/prices"] }]) {
    await db.update(siteChange).set({ checked: { at: "", ok: false, ...more } }).where(eq(siteChange.id, id));
    expect(await changesPage(siteId)).toContain(en.changes.wrong);
  }
});

it("says that nothing needs attention, in green, only after point zero, with a visit of now that got an answer and without an alert", async () => {
  const { id: early } = await newSite("early.example", { probedAt: minutes(1) });
  expect(await first(early)).toEqual({ said: en.changes.afterZero, isGreen: false });
  const { siteId, pageId } = await watched();
  expect(await first(siteId)).toEqual({ said: en.changes.said.clear, isGreen: true });
  await db.update(site).set({ probedAt: minutes(40) }).where(eq(site.id, siteId));
  expect(await first(siteId)).toEqual({ said: en.changes.said.late, isGreen: false });
  await db.update(site).set({ probedAt: minutes(3) }).where(eq(site.id, siteId));
  const [{ id }] = await db.insert(siteOutage).values({ siteId, agent: "browser", since: minutes(4) }).returning();
  expect(await first(siteId)).toEqual({ said: en.changes.said.failing, isGreen: false });
  await db.update(siteOutage).set({ problem: "reader_refused" }).where(eq(siteOutage.id, id));
  expect(await first(siteId)).toEqual({ said: en.changes.said.notLetIn, isGreen: false });
  await db.delete(siteOutage);
  stored.alerts = [alertOf(await changed({ siteId, pageId }))];
  expect(await first(siteId)).toEqual({ said: "1 alert is waiting.", isGreen: false });
});

it("draws the changes by day, where a day without a look is a gap and never a zero", async () => {
  const { siteId, pageId } = await watched();
  const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
  const look = (days: number, status: "done" | "failed" = "done") => db.insert(run).values({ siteId, kind: "drift", status, createdAt: daysAgo(days) });
  await changed({ siteId, pageId, at: daysAgo(4) });
  // One day alone is no course.
  expect(await changesHtml(siteId)).not.toContain("changes-by-day");
  for (const days of [40, 4, 3, 1]) await look(days);
  await look(2, "failed");
  const { course } = (await changesNow(siteId, { page: 1 }, DEPS, new Date()))!;
  expect(course.map(({ count }) => count)).toEqual([1, 0, null, 0]);
  const drawn = await changesHtml(siteId);
  expect(drawn).toContain("changes-by-day");
  // A daily check is no measurement.
  expect(drawn).toContain("Last check, ");
  expect(drawn).not.toContain("Last measurement");
});

it("[U.12] a rebuilt website: the same change on 27 pages is one row that opens, with one decision for all; other changes go on to the next page", async () => {
  const { siteId, pageId } = await watched();
  const at = minutes(60);
  const pages = await db.insert(page).values(Array.from({ length: 27 }, (_, i) => ({ siteId, address: `/p${i}`, kind: "other" as const, studied: true }))).returning();
  const alike = await Promise.all(pages.map(({ id }) => changed({ siteId, pageId: id, at })));
  // The same page twice on one day is no second page.
  const twice = await changed({ siteId, pageId: pages[0].id, at });
  stored.alerts = [...alike, twice].map(alertOf);
  const one = await changesPage(siteId);
  expect(one).toContain("The title changed On 27 pages");
  expect(one.match(/The title changed/g)).toHaveLength(2);
  expect(one).toContain("/p26");
  expect(one).toContain("Decide all (28)");
  expect(one).not.toContain("Page 1 of");
  await db.delete(siteChange);
  const ids: string[] = [];
  for (let i = 0; i < 27; i++) ids.push(await changed({ siteId, pageId, at: minutes(i * 1440 + 60) }));
  stored.alerts = ids.map(alertOf);
  const seen = await changesPage(siteId);
  expect(seen.match(/The title changed/g)).toHaveLength(20);
  expect(seen).toContain("Page 1 of 2");
  // The last one of the second page was decided: what still waits is shown.
  stored.alerts = ids.slice(0, 20).map(alertOf);
  const clamped = await changesPage(siteId, { view: "open", page: "2" });
  expect(clamped).toContain("The title changed");
  expect(clamped).not.toContain("Nothing waits for a decision");
  expect(await markChangesAction(siteId, ids, true, " Relaunch ")).toEqual({ ok: true });
  expect(await db.$count(siteChange, and(eq(siteChange.planned, true), eq(siteChange.note, "Relaunch"), eq(siteChange.markedBy, signedIn.id)))).toBe(27);
});

it("a decision touches only changes of this site, never one of a date alone, and refuses what is no decision", async () => {
  const { siteId, pageId } = await watched();
  const date = await changed({ siteId, pageId, field: "date" });
  const { id: other } = await newSite("other.example");
  const foreign = await changed({ siteId: other });
  expect(await markChangesAction(siteId, [date, foreign], true, "")).toEqual({ ok: false, error: "not_found" });
  expect(await db.$count(siteChange, eq(siteChange.planned, true))).toBe(0);
  for (const [ids, note] of [[[], ""], [["no-id"], ""], [[date], "x".repeat(501)]] as const) expect(await markChangesAction(siteId, [...ids], true, note)).toEqual({ ok: false, error: "input_invalid" });
});

it("[U.8] only an admin has the measurement repeated, after seeing the first date, and switching it off takes the plan away", async () => {
  const { siteId } = await watched();
  const choice = () => words(createElement(Rhythm, { siteId, estimate: "[estimate]" }));
  expect(await choice()).toContain("Repeating the measurement: Off");
  await expect(rhythmAction(siteId, true)).rejects.toThrow("not an admin");
  signedIn.role = "admin";
  // What the dialog says before the yes.
  const asked = async () => words((await Rhythm({ siteId, estimate: "[estimate]" }))!.props.children[0].props.about);
  expect(await asked()).toContain("The first time:");
  await db.update(site).set({ autoPausedAt: new Date() });
  const held = await asked();
  expect(held).toContain("It waits: paid readings are switched off");
  expect(held).not.toContain("The first time:");
  await db.update(site).set({ autoPausedAt: null });
  expect(await rhythmAction(siteId, true)).toEqual({ ok: true });
  const [{ since }] = await db.select({ since: site.measureSince }).from(site);
  expect(since).not.toBeNull();
  // Asked again it keeps its day.
  await rhythmAction(siteId, true);
  expect((await db.select({ since: site.measureSince }).from(site))[0].since).toEqual(since);
  await db.insert(runPlan).values([{ siteId, kind: "cycle", startsAt: new Date() }, { siteId, kind: "drift", startsAt: new Date() }]);
  expect(await rhythmAction(siteId, false)).toEqual({ ok: true });
  expect((await db.select({ kind: runPlan.kind }).from(runPlan)).map(({ kind }) => kind)).toEqual(["drift"]);
  expect(await rhythmAction(randomUUID(), true)).toEqual({ ok: false, error: "site_gone" });
  const { id: early } = await newSite("early.example");
  expect(await words(createElement(Rhythm, { siteId: early, estimate: "" }))).toBe("");
});

it("[J.4] the yes to repeating names the readings of competitors with their cost, and a switch that was on already waits for an admin's own yes", async () => {
  const { siteId } = await watched();
  await db.insert(firm).values(["nowak.example", "ekspres-plus.example"].map((host) => ({ siteId, name: host, host, reason: "added" })));
  const stored = async () => (await db.select({ rivalsSince: site.rivalsSince }).from(site))[0].rivalsSince;
  const yes = () => words(createElement(ComparisonYes, { siteId }));
  const button = en.costs.repeat.rivals.button;
  signedIn.role = "admin";
  const dialog = await words((await Rhythm({ siteId, estimate: "" }))!.props.children[0].props.about);
  expect(dialog).toContain("linking domains, the posts of their listings and press");
  expect(dialog).toMatch(/A comparison of 2 firms: up to about \$0\.13\. For 5 firms: up to about \$0\.32\./);
  // Off, the switch is the only way on.
  expect(await yes()).toBe("");
  // On since before competitors were compared: nothing new is paid for yet.
  await db.update(site).set({ measureSince: new Date("2026-12-01T10:00:00Z") });
  expect(await stored()).toBeNull();
  expect(await words(createElement(Rhythm, { siteId, estimate: "" }))).toMatch(new RegExp(`\\$0\\.32\\. ${button}`));
  signedIn.role = "member";
  expect(await yes()).toBe("");
  await expect(rhythmAction(siteId, true)).rejects.toThrow("not an admin");
  expect(await stored()).toBeNull();
  signedIn.role = "admin";
  expect(await rhythmAction(siteId, true)).toEqual({ ok: true });
  const said = await stored();
  expect(said).not.toBeNull();
  expect((await db.select({ since: site.measureSince }).from(site))[0].since).toEqual(new Date("2026-12-01T10:00:00Z"));
  expect(await yes()).toBe("");
  await rhythmAction(siteId, true);
  expect(await stored()).toEqual(said);
  await rhythmAction(siteId, false);
  expect(await stored()).toBeNull();
});

it("[S.5] the overview says what is new since the last visit, that nothing is, and nothing at all on the first visit", async () => {
  const { siteId } = await watched();
  const seen = () => words(createElement(SinceVisit, { siteId, deps: DEPS }));
  expect(await seen()).toBe("");
  stored.since = { since: minutes(600), lines: [] };
  expect(await seen()).toContain("Nothing new.");
  stored.since.lines = [{ kind: "needs_you", count: 2, at: minutes(5), href: "/a" }, { kind: "outage", count: 1, from: minutes(60), at: minutes(6), href: "/a" }, { kind: "failed", count: 1, at: minutes(6), href: "/b" }, { kind: "measurement", count: 1, at: minutes(6), href: "/b" }, { kind: "change", count: 1, at: minutes(7), href: "/c" }];
  expect(await seen()).toMatch(/2 new things to look at .* The website did not answer from .* to .* 1 measurement did not succeed .* 1 finished measurement .* 1 change on the website/);
});
