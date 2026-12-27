import { eq } from "drizzle-orm";
import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../../../messages/en.json";
import { openWrong, type View } from "@/features/answers";
import { db } from "@/platform/db/client";
import { answer, answerReading, answerStatement, appSetting, mentionData, question, questionSet, run, runStep, site } from "@/platform/db/schema";
import { asked, newMember, newSite } from "@/test/sites";
import { AiView } from "./view";

const about = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
vi.mock("next-intl/server", () => ({ getTranslations: async (namespace?: "nav") => createTranslator({ ...about, namespace }), getFormatter: async () => createFormatter(about), getLocale: async () => "en" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams(), notFound: () => { throw new Error("not found"); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/platform/auth/session", () => ({ requireMember: async () => ({ user: { id: "member", role: "member" } }) }));
// They have tests of their own.
vi.mock("../header", () => ({ Header: () => null, titled: () => async () => ({}) }));
vi.mock("../next", () => ({ nextStepOf: async () => "the next step" }));
beforeEach(async () => {
  await db.delete(site);
  await db.delete(appSetting).where(eq(appSetting.name, "openrouter"));
});
afterAll(async () => {
  await db.delete(site);
  await db.delete(appSetting).where(eq(appSetting.name, "openrouter"));
  await db.$client.end();
});

const VIEWS = ["recommended", "said", "cited"] as const;
async function html(id: string, view: View, search: Record<string, string> = {}) {
  const screen = await AiView({ view, params: Promise.resolve({ id }), searchParams: Promise.resolve(search) });
  const stream = await renderToReadableStream(createElement(NextIntlClientProvider, about as unknown as Parameters<typeof NextIntlClientProvider>[0], screen));
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<!--.*?-->/g, "").replace(/&#x27;/g, "'");
}
const all = async (id: string) => Object.fromEntries(await Promise.all(VIEWS.map(async (view) => [view, await html(id, view)] as const))) as Record<View, string>;

const READER = { model: "example/reader", canonical: "example/reader", promptVersion: 1 };
/** A point zero with one answer that says `prices` of the firm. Without `prices` nobody read it. */
async function measured({ prices, status = "done", text = "W Krakowie polecam Serwis Kowalski." }: { prices?: number; status?: "done" | "waiting"; text?: string }) {
  const by = await newMember();
  const { id } = await newSite("example.com", { brand: "Serwis Kowalski", city: "Kraków", services: ["Naprawa"], confirmedAt: new Date(), confirmedBy: by });
  const [set] = await db.insert(questionSet).values({ siteId: id, version: 1 }).returning();
  const [one] = await db.insert(question).values({ ...(await asked(id, set.id, 1, "Kto naprawi ekspres?")), basket: "buying" }).returning();
  await db.update(questionSet).set({ approvedAt: new Date(), approvedBy: by }).where(eq(questionSet.id, set.id));
  const [{ id: runId }] = await db.insert(run).values({ siteId: id, kind: "point_zero", status, questionSetId: set.id }).returning();
  const [{ id: answerId }] = await db.insert(answer).values({ siteId: id, runId, questionId: one.id, platform: "chatgpt", origin: "app", repetition: 1, attempt: 1, state: "valid", basis: "searched", text, language: "pl", answeredAt: new Date() }).returning();
  const read = async (by: string, version: typeof READER, count: number) => {
    const [{ id: readingId }] = await db.insert(answerReading).values({ siteId: id, answerId, runId: by, ...version, madeWith: "one", refused: false, treatment: "described", quote: null, recommended: [{ name: "Serwis Kowalski", quote: "Serwis Kowalski" }] }).returning();
    if (count) await db.insert(answerStatement).values(Array.from({ length: count }, (_, i) => ({ readingId, position: i + 1, type: "price" as const, priceOf: "firm" as const, quote: `usługa numer ${i} za ${i + 100} zł`, value: `${i + 100} zł`, verdict: i % 2 ? ("stale" as const) : ("invented" as const), unchecked: null })));
  };
  if (prices !== undefined) await read(runId, READER, prices);
  return { id, runId, read };
}
const values = (page: string) => [...page.matchAll(/>(\d+ zł)<\/span>/g)].map(([, value]) => value);

it("before a measurement each of the three pages says so, and a firm not to be confused with can be added", async () => {
  const { id } = await newSite("example.com");
  const pages = await all(id);
  for (const view of VIEWS) {
    expect(pages[view], view).toContain(en.analysis.emptyTitle);
    expect(pages[view], view).toContain("the next step");
    for (const label of Object.values(en.analysis.views)) expect(pages[view], view).toContain(label);
  }
  expect(pages.said).toContain('id="lookalike-value"');
  expect(pages.said).not.toContain(en.analysis.foundEmpty);
  expect(await openWrong(id)).toBeNull();
});

it("answers that nobody read or that are held leave no page blank and give no count", async () => {
  const unread = await measured({});
  await db.insert(mentionData).values({ runId: unread.runId, part: "named google", value: { about: "Serwis Kowalski", country: "PL", state: "empty" }, at: new Date() });
  const pages = await all(unread.id);
  for (const view of VIEWS) expect(pages[view], view).toContain(en.analysis.notReadAll);
  expect(pages.said).toContain('id="lookalike-value"');
  // Whether the name is there is not known, which is not "no".
  expect(pages.said).not.toContain(en.analysis.foundEmpty);
  expect(pages.cited).toContain('data-testid="database"');
  expect(await openWrong(unread.id)).toBeNull();

  await db.delete(site);
  const held = await measured({ status: "waiting" });
  await db.insert(runStep).values({ runId: held.runId, position: 0, key: "read_answers", provider: "openrouter", status: "waiting", errorCode: "reading_limit", done: 0, total: 1 });
  for (const [view, page] of Object.entries(await all(held.id))) expect(page, view).toContain(en.answers.held);
});

it("a name that no answer holds leads to the settings of the site", async () => {
  const { id } = await measured({ prices: 0, text: "W Krakowie nikogo nie polecam." });
  const said = await html(id, "said");
  expect(said).toContain(en.analysis.foundEmpty);
  expect(said).toMatch(new RegExp(`href="/sites/${id}/settings"[^>]*>${en.analysis.foundEmptyAction}<`));
});

it("each block stands on one of the pages", async () => {
  const { id } = await measured({ prices: 1 });
  const pages = await all(id);
  const at = (mark: string) => VIEWS.filter((view) => pages[view].includes(mark));
  expect(at('data-testid="read"')).toEqual([...VIEWS]);
  expect(at('data-testid="figures"')).toEqual(["recommended"]);
  expect(at(en.analysis.tableHelp)).toEqual(["recommended"]);
  expect(at(en.analysis.head.how)).toEqual([...VIEWS]);
  // What explains the measurement comes after what it says.
  for (const view of VIEWS) expect(pages[view], view).toMatch(/data-testid="conclusion"[^]*data-testid="read"/);
  expect(at('data-testid="claims"')).toEqual(["said"]);
  expect(at('data-testid="names"')).toEqual(["said"]);
  // One answer is too few to say that nobody names a source.
  expect(at(en.analysis.cites.few)).toEqual(["cited"]);
  expect(at(en.analysis.noSources)).toEqual([]);
  // The names belong to the page; how it was measured closes it.
  expect(pages.said).toMatch(/id="names"[^]*data-testid="read"/);
});

it("the count of the menu equals the wrong statements on the pages of the list", async () => {
  const { id } = await measured({ prices: 47 });
  const [first, second, past] = [values(await html(id, "said")), values(await html(id, "said", { claims: "2" })), values(await html(id, "said", { claims: "9" }))];
  expect([first.length, second.length]).toEqual([25, 22]);
  expect(new Set([...first, ...second]).size).toBe(await openWrong(id));
  expect(past).toEqual(second);
});

it("[L.2] both readings of point zero stand under the figures, and that it waits for the current model stands on every page", async () => {
  const { id, read } = await measured({ prices: 1 });
  const other = { ...READER, model: "example/other", canonical: "example/other" };
  const [{ id: again }] = await db.insert(run).values({ siteId: id, kind: "analysis", status: "done", createdAt: new Date(Date.now() + 1000), parameters: { zero: other } }).returning();
  await read(again, other, 0);
  const value = JSON.stringify({ sealed: null, reading: { id: "example/third", canonical: "example/third", reasoning: false, expires: null }, writing: null });
  await db.insert(appSetting).values({ name: "openrouter", value });
  const pages = await all(id);
  expect(VIEWS.filter((view) => pages[view].includes('data-testid="zero-versions"'))).toEqual(["recommended"]);
  expect(pages.recommended.indexOf('data-testid="zero-versions"')).toBeGreaterThan(pages.recommended.indexOf('data-testid="figures"'));
  expect(VIEWS.filter((view) => pages[view].includes('data-testid="zero-waits"'))).toEqual([...VIEWS]);
});

it("[U.1] one question to one assistant is too few to say how often the firm is recommended, and a running measurement says so instead", async () => {
  const few = await measured({ prices: 0 });
  expect(await html(few.id, "recommended")).toContain(en.score.conclusion.few);
  await db.update(run).set({ status: "running" }).where(eq(run.id, few.runId));
  const running = await all(few.id);
  for (const view of VIEWS) expect(running[view], view).toMatch(new RegExp(`data-testid="conclusion">${en.score.conclusion.running}<`));
});

it("what is counted from opens over the page of the statements, and answers that failed have their way out at the top", async () => {
  const { id, runId } = await measured({ prices: 2 });
  expect(await html(id, "said", { figure: "facts_correct" })).toContain('href="/sites/' + id + '/ai/said?figure=facts_correct"');
  await db.update(run).set({ kind: "trial" }).where(eq(run.id, runId));
  const again = `>${en.analysis.readAgain}<`;
  const whole = await html(id, "recommended");
  expect(whole.indexOf(again)).toBeGreaterThan(whole.indexOf('data-testid="read"'));
  await db.update(answerReading).set({ problem: "content_blocked", treatment: null });
  const failed = await html(id, "recommended");
  expect(failed.split(again)).toHaveLength(2);
  expect(failed.indexOf(again)).toBeLessThan(failed.indexOf('data-testid="conclusion"'));
});

it("[U.11] a field of squares says its count in words, and an address of a closed part finds that part open", async () => {
  const { id } = await measured({ prices: 0 });
  const page = await html(id, "recommended");
  expect(page).toMatch(/aria-label="P01, ChatGPT: 1 of 1, missing: 2"/);
  expect(page).not.toMatch(/<details[^>]* open/);
  expect(await html(id, "recommended", { open: "figures" })).toMatch(/<details[^>]* open=""[^>]*><summary[^>]*><h2[^>]*>All figures/);
});
