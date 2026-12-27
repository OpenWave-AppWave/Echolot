import { eq } from "drizzle-orm";
import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../../messages/en.json";
import { markCorrected } from "@/platform/db/corrected";
import { db } from "@/platform/db/client";
import { answer, answerReading, finding, question, questionSet, run, runScore, runStep, site, siteProbe, task } from "@/platform/db/schema";
import { asked, newMember, newSite } from "@/test/sites";
import ConnectDataPage from "./connect/page";
import { siteCounts } from "./counts";
import DataPage from "./data/page";
import OverviewPage from "./page";
import ProfilePage from "./profile/page";
import TasksPage from "./tasks/page";

const about = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
vi.mock("next-intl/server", () => ({ getTranslations: async (namespace?: "nav") => createTranslator({ ...about, namespace }), getFormatter: async () => createFormatter(about), getLocale: async () => "en" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams(), redirect: (to: string) => { throw new Error(to); }, notFound: () => { throw new Error("not found"); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/platform/auth/session", () => ({ requireMember: async () => ({ user: { id: "member", role: "admin", reduceMotion: false } }) }));
// They have tests of their own; here only their place matters.
vi.mock("@/features/bing", () => ({ BingCard: () => "the card of Bing", Submissions: () => "the card of IndexNow" }));
vi.mock("@/features/bot-logs", () => ({ LogsCard: () => "the card of the logs" }));
beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

async function html(screen: ReactNode) {
  const stream = await renderToReadableStream(createElement(NextIntlClientProvider, about as unknown as Parameters<typeof NextIntlClientProvider>[0], screen));
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<!--.*?-->/g, "");
}
const props = (id: string, search: Record<string, string> = {}) => ({ params: Promise.resolve({ id }), searchParams: Promise.resolve(search) });
const tasks = async (id: string) => html(await TasksPage(props(id)));
const connections = async (id: string) => html(await ConnectDataPage(props(id)));

async function confirmed() {
  const by = await newMember();
  return { by, id: (await newSite("example.com", { confirmedAt: new Date(), confirmedBy: by })).id };
}
/** A site whose questions are approved, with its point zero. */
async function measured(status: "waiting" | "failed" | "done") {
  const { by, id } = await confirmed();
  // A worker that reports: with a silent one the next step says that the audit waits for a person.
  await db.update(site).set({ workerSeenAt: new Date() }).where(eq(site.id, id));
  const [set] = await db.insert(questionSet).values({ siteId: id, version: 1 }).returning();
  await db.insert(question).values({ ...(await asked(id, set.id, 1, "Kto naprawi ekspres?")), basket: "buying" });
  await db.update(questionSet).set({ approvedAt: new Date(), approvedBy: by }).where(eq(questionSet.id, set.id));
  const [{ id: runId }] = await db.insert(run).values({ siteId: id, kind: "point_zero", status, questionSetId: set.id }).returning();
  return { id, runId };
}

it("the tasks and their count in the menu follow a correction", async () => {
  const { id: siteId, runId } = await measured("done");
  const find = (code: string) => db.insert(finding).values({ siteId, runId, stage: 3, strength: "strong", receiver: "task", code, evidence: "confirmed", tool: "read_website", measuredAt: new Date(), parameters: {}, rawResponseId: crypto.randomUUID(), details: {} });
  await find("noindex");
  await markCorrected(siteId);
  expect(await tasks(siteId)).toContain(en.tasks.matter.noindex.title);
  expect((await siteCounts(siteId)).tasks).toBe(1);
  await find("sitemap_missing");
  expect(await tasks(siteId)).not.toContain(en.tasks.matter.sitemap.title);
  await markCorrected(siteId);
  // The menu may be drawn before the page, and it counts the same.
  expect((await siteCounts(siteId)).tasks).toBe(2);
  expect(await tasks(siteId)).toContain(en.tasks.matter.sitemap.title);
});

it.each([["waiting", "Audit zero is under way"], ["failed", "Audit zero did not succeed"]] as const)("a point zero that is %s has no list of tasks and no count, and says where it is", async (status, said) => {
  const { id } = await measured(status);
  const page = await tasks(id);
  expect(page).toContain(en.tasks.list.before);
  expect(page).toContain(said);
  expect(page).not.toContain("tasks-list");
  expect((await siteCounts(id)).tasks).toBeUndefined();
});

it("the settings of panels stand last in Connections, also before the questions are approved", async () => {
  const { id } = await confirmed();
  const page = await connections(id);
  const order = ['data-testid="google-card"', "the card of Bing", "the card of the logs", "the card of IndexNow", 'data-testid="owner-link"', 'data-testid="panel-settings"'].map((one) => page.indexOf(one));
  expect(order).not.toContain(-1);
  expect(order).toEqual(order.toSorted((a, b) => a - b));
  // The card of Google leads on while the site is set up; there is one next step.
  expect(page).toContain(en.google.skipOn);
  expect(page).not.toContain('data-testid="next-step"');
});

it("after point zero the card of Google has no step, and the next one is a link above it", async () => {
  const { id } = await measured("waiting");
  const page = await connections(id);
  expect(page).not.toContain(en.google.skipBack);
  expect(page).toContain('data-testid="panel-settings"');
  expect(page.indexOf('data-testid="next-step"')).toBeGreaterThan(-1);
  expect(page.indexOf('data-testid="next-step"')).toBeLessThan(page.indexOf('data-testid="google-card"'));
});

it("the profile waits to be checked as step 2, and once saved the page leads on and to the settings", async () => {
  const { id } = await newSite("example.com", { confirmedAt: null });
  const waiting = await html(await ProfilePage(props(id)));
  expect(waiting).toContain("Step 2 of 4: check the profile of the firm");
  expect(waiting).not.toContain('data-testid="next-step"');
  await expect(connections(id)).rejects.toThrow(`/sites/${id}/profile`);
  await db.delete(site);
  const saved = await html(await ProfilePage(props((await confirmed()).id)));
  expect(saved).toContain("The profile is saved.");
  expect(saved).toMatch(/href="\/sites\/[0-9a-f-]+\/settings"/);
  expect(saved.match(/data-testid="next-step"/g)).toHaveLength(1);
});

/** Point zero with three read answers, of which `hits` recommend the firm, a score and `tasks` tasks. */
async function scored(tasks: number, hits = 1) {
  const { id, runId } = await measured("done");
  await db.update(site).set({ brand: "Example", city: "Kraków" }).where(eq(site.id, id));
  const [{ id: questionId }] = await db.select().from(question);
  for (const repetition of [1, 2, 3]) {
    const name = repetition <= hits ? "Example" : "Serwis Nowak";
    const [{ id: answerId }] = await db.insert(answer).values({ siteId: id, runId, questionId, platform: "chatgpt", origin: "app", repetition, attempt: 1, state: "valid", basis: "searched", text: `Polecam ${name} z Krakowa.`, language: "pl", answeredAt: new Date() }).returning();
    await db.insert(answerReading).values({ siteId: id, answerId, runId, model: "example/reader", promptVersion: 1, madeWith: "one", refused: false, treatment: "described", quote: null, recommended: [{ name, quote: name }] });
  }
  const stages = [1, 2, 3, 4, 5].map((stage) => ({ stage, points: stage === 3 ? 1 : 2, verdict: "partial", decided: [], missing: ["noindex"], unread: [] }));
  await db.insert(runScore).values({ siteId: id, runId, version: 1, rulesVersion: 3, score: 60, stages, gate: [], inputs: {} });
  if (tasks) await db.insert(task).values(Array.from({ length: tasks }, (_, i) => ({ siteId: id, matter: "title", place: `/${i}`, stage: 3, strength: "medium" as const, impact: 2, effort: "s" as const, owner: "us" as const, area: "content" as const, phase: "F5", isGuess: false, reasons: [] })));
  return { id, runId };
}
const overview = async (id: string, search: Record<string, string> = {}) => html(await OverviewPage(props(id, search)));
const at = (page: string, ...signs: string[]) => signs.map((one) => page.indexOf(one));
const conclusion = (page: string) => page.match(/data-testid="conclusion">([^<]*)</)?.[1];
/** Buttons and links that lead on: at most one on a page. */
const primary = (page: string) => page.match(/data-slot="button" data-variant="default"|class="[^"]*\bbg-primary\b[^"]*"/g) ?? [];

it("[U.10] the overview says the conclusion first, then the figures, the next step and the stages, with one button", async () => {
  const { id, runId } = await scored(5);
  const page = await overview(id);
  expect(conclusion(page)).toBe("Assistants recommend the firm in 1 of 3 buying answers. Most to improve: bot access to the website.");
  const order = at(page, 'data-testid="conclusion"', "Recommendations</p>", 'data-testid="answers-measured"', 'data-testid="do-now"', 'data-testid="question-bars"', 'data-testid="site-result"');
  expect(order).not.toContain(-1);
  expect(order).toEqual(order.toSorted((a, b) => a - b));
  expect(primary(page)).toHaveLength(1);
  expect(page.match(/data-testid="next-step"/g)).toHaveLength(1);
  expect(page).toContain(`href="/sites/${id}/runs/${runId}"`);
  expect(page).toContain(`href="/api/sites/${id}/runs/${runId}/brief"`);
  // The three sentences stand in the report, what happens behind stands with the data.
  expect(page).not.toContain('data-testid="summary"');
  expect(page).not.toContain(en.runs.background);
  expect(await html(await DataPage({ params: Promise.resolve({ id }) }))).toContain(en.runs.background);
});

it("[U.11] the evidence of one stage opens under the figures, by its number or by a check of it, and no other", async () => {
  const { id, runId } = await scored(1);
  const probe = { siteId: id, runId, address: "/", at: new Date(), facts: {} };
  await db.insert(siteProbe).values([{ ...probe, kind: "page", problem: "website_timeout" }, { ...probe, kind: "content", address: "answers", facts: { valid: 0, read: 0, wrong: 0, ownCited: 0, searched: 0, onSite: [], disagreements: 0 } }, { ...probe, kind: "google", address: "chosen", facts: { phrases: [] } }]);
  const stages = ["index-stage", "candidate-stage", "access-stage", "understanding-stage", "citation-stage"];
  const open = async (search: Record<string, string>) => {
    const page = await overview(id, search);
    return stages.filter((one) => page.includes(`data-testid="${one}"`));
  };
  expect(await open({})).toEqual([]);
  expect(await open({ stage: "6" })).toEqual([]);
  for (const [i, one] of stages.entries()) expect(await open({ stage: `${i + 1}` })).toEqual([one]);
  expect(await open({ check: "noindex" })).toEqual(["access-stage"]);
});

it("without a task the overview says so and has no button that leads on", async () => {
  const { id } = await scored(0, 0);
  const page = await overview(id);
  // One question on one assistant is not enough to say "in none" (U.1).
  expect(conclusion(page)).toContain("Too few answers to say how often assistants recommend the firm.");
  expect(page).toContain(en.score.empty);
  expect(primary(page)).toHaveLength(0);
});

it("before point zero, and while the first one runs, only the next step stands on the overview, with the map once something works", async () => {
  const { id } = await confirmed();
  const before = await overview(id);
  expect(conclusion(before)).toBeUndefined();
  for (const absent of ["question-bars", "site-result", "do-now", "answers-measured"]) expect(before).not.toContain(absent);
  expect(before.match(/data-testid="next-step"/g)).toHaveLength(1);
  expect(before).not.toContain("/brief");
  await db.delete(site);

  const { id: running, runId } = await measured("waiting");
  await db.insert(runStep).values({ runId, position: 1, key: "ask_chatgpt", platform: "chatgpt", status: "running", startedAt: new Date() });
  await db.update(run).set({ status: "running" }).where(eq(run.id, runId));
  const page = await overview(running);
  expect(conclusion(page)).toBeUndefined();
  expect(page).toContain("Audit zero is under way");
  expect(page).toContain(en.runs.background);
  expect(page).not.toContain("question-bars");
  expect(page).not.toContain("/brief");
});

it.each([
  ["running", null, "A model is reading the answers"],
  ["waiting", "reading_limit", "Reading the answers waits until an admin raises the cost limit."],
  ["waiting", "limit_raised", "A model is reading the answers"],
  ["waiting", "balance_low", "The measurement stands still"],
] as const)("a later reading that is %s with the code %s says so in place of the older conclusion", async (status, errorCode, said) => {
  const { id } = await scored(1);
  const [{ id: runId }] = await db.insert(run).values({ siteId: id, kind: "analysis", status }).returning();
  await db.insert(runStep).values({ runId, position: 1, key: "read_answers", status, errorCode, startedAt: new Date() });
  const page = await overview(id);
  expect(conclusion(page)).toContain(said);
  expect(page).not.toContain("answers-measured");
  expect(primary(page)).toHaveLength(1);
});
