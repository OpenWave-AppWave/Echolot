import { eq, ne } from "drizzle-orm";
import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../../messages/en.json";
import { analysisNow } from "@/features/answers";
import { phrasesMoved } from "@/features/search/server";
import { addDays, dayIn } from "@/lib/days";
import { markCorrected } from "@/platform/db/corrected";
import { db } from "@/platform/db/client";
import { answer, answerReading, answerSource, finding, followedPhrase, phrase, positionReading, question, questionSet, run, runScore, runStep, site, siteProbe, task } from "@/platform/db/schema";
import { asked, newMember, newSite } from "@/test/sites";
import ConnectDataPage from "./connect/page";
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

it("the tasks follow a correction", async () => {
  const { id: siteId, runId } = await measured("done");
  const find = (code: string) => db.insert(finding).values({ siteId, runId, stage: 3, strength: "strong", receiver: "task", code, evidence: "confirmed", tool: "read_website", measuredAt: new Date(), parameters: {}, rawResponseId: crypto.randomUUID(), details: {} });
  await find("noindex");
  await markCorrected(siteId);
  expect(await tasks(siteId)).toContain(en.tasks.matter.noindex.title);
  await find("sitemap_missing");
  expect(await tasks(siteId)).not.toContain(en.tasks.matter.sitemap.title);
  await markCorrected(siteId);
  expect(await tasks(siteId)).toContain(en.tasks.matter.sitemap.title);
});

it.each([["waiting", "Audit zero is under way"], ["failed", "Audit zero did not succeed"]] as const)("a point zero that is %s has no list of tasks, and says where it is", async (status, said) => {
  const { id } = await measured(status);
  const page = await tasks(id);
  expect(page).toContain(en.tasks.list.before);
  expect(page).toContain(said);
  expect(page).not.toContain("tasks-list");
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

/** Point zero with read answers, three unless said otherwise, of which `hits` recommend the firm, a score and `tasks` tasks. */
async function scored(tasks: number, hits = 1, repetitions = [1, 2, 3]) {
  const { id, runId } = await measured("done");
  await db.update(site).set({ brand: "Example", city: "Kraków" }).where(eq(site.id, id));
  const [{ id: questionId }] = await db.select().from(question);
  for (const repetition of repetitions) {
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
const plain = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
/** The names of the large figures, in their order. */
const large = (page: string) => [...page.matchAll(/role="group" aria-label="([^"]+)" class="row-span-3/g)].map(([, name]) => name);
const part = (page: string, id: string) => plain(page.match(new RegExp(`<p[^>]*data-testid="${id}"[^>]*>.*?</p>`))?.[0] ?? "");
/** Buttons and links that lead on: at most one on a page. */
const primary = (page: string) => page.match(/data-slot="button" data-variant="default"|class="[^"]*\bbg-primary\b[^"]*"/g) ?? [];

it("[U.10] the overview says the conclusion first, then the figures, the next step and the stages, with one button", async () => {
  const { id, runId } = await scored(5);
  const page = await overview(id);
  expect(conclusion(page)).toBe("Assistants recommend the firm in 1 of 3 buying answers.");
  const order = at(page, 'data-testid="conclusion"', "Recommendations</p>", 'data-testid="freshness"', 'data-testid="do-now"', 'data-testid="answer-funnel"', 'data-testid="question-bars"', 'data-testid="site-result"', en.overview.whereFrom);
  expect(order).not.toContain(-1);
  expect(order).toEqual(order.toSorted((a, b) => a - b));
  expect(primary(page)).toHaveLength(1);
  expect(page.match(/data-testid="next-step"/g)).toHaveLength(1);
  // Three large figures and no more; without a phrase in Google the website as a source is one of them.
  expect(large(page)).toEqual(["Recommendations", "Your website as a source", "Score"]);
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
  for (const absent of ["question-bars", "answer-funnel", "site-result", "do-now", "freshness", "answers-measured", en.overview.whereFrom]) expect(before).not.toContain(absent);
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
  for (const absent of ["question-bars", "answer-funnel", "freshness"]) expect(page).not.toContain(absent);
  expect(large(page)).not.toContain("Recommendations");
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
  // Half a reading is no figure and no picture; the score of the last whole measurement stays with its day.
  for (const absent of ["answers-measured", "answer-funnel", "question-bars"]) expect(page).not.toContain(absent);
  expect(large(page)).toEqual(["Score"]);
  // The answers are there, and what is done with them is not "no data".
  expect(part(page, "freshness")).toMatch(/^Answers: being read\. Score: \w+ \d+\./);
  expect(primary(page)).toHaveLength(1);
});

const ZONE = "Europe/Warsaw";
const ago = (days: number) => addDays(dayIn(new Date(), ZONE), -days);
const noon = (days: number) => new Date(`${ago(days)}T12:00:00Z`);
const short = (at: Date) => createFormatter(about).dateTime(at, { day: "numeric", month: "short", ...(at.getFullYear() !== new Date().getFullYear() && { year: "numeric" }) });
/** Two phrases of point zero, 14 days ago: one left the first ten for good. `late`: the other one is read only since then. */
async function inGoogle({ id, runId }: { id: string; runId: string }, late = false) {
  await db.update(run).set({ createdAt: noon(14) }).where(eq(run.id, runId));
  await db.update(site).set({ timeZone: ZONE }).where(eq(site.id, id));
  const addedBy = await newMember();
  const phrases = await db.insert(phrase).values(["one", "two"].map((text) => ({ text, siteId: id, country: "PL", language: "pl", origin: "idea" as const }))).returning();
  const [left, stays] = await db.insert(followedPhrase).values(phrases.map((one) => ({ phraseId: one.id, siteId: id, purpose: "offer" as const, city: "Kraków", locationCode: 1011367, core: true, onMaps: false, addedBy, addedAt: noon(300) }))).returning();
  const read = (followedId: string, day: number, rank: number) => ({ followedId, siteId: id, surface: "google" as const, day: ago(day), rank, url: "https://example.com/", otherUrls: [], depth: 20 });
  await db.insert(positionReading).values(Array.from({ length: 22 }, (_, day) => [read(left.id, day, day < 12 ? 15 : 5), ...(late && day > 11 ? [] : [read(stays.id, day, 2)])]).flat());
}
/** The same questions asked again a week later, when nobody recommends the firm, with a score. */
async function repeated({ id, runId }: { id: string; runId: string }, score: number) {
  const [first] = await db.select().from(run).where(eq(run.id, runId));
  const [{ id: next }] = await db.insert(run).values({ siteId: id, kind: "cycle", status: "done", questionSetId: first.questionSetId, createdAt: noon(7) }).returning();
  for (const one of await db.select().from(answer).where(eq(answer.runId, runId))) {
    const [{ id: answerId }] = await db.insert(answer).values({ ...one, id: undefined, runId: next, text: "Polecam Serwis Nowak z Krakowa." }).returning();
    await db.insert(answerReading).values({ siteId: id, answerId, runId: next, model: "example/reader", promptVersion: 1, madeWith: "one", refused: false, treatment: "described", quote: null, recommended: [{ name: "Serwis Nowak", quote: "Serwis Nowak" }] });
  }
  // Counted alike, so that the two are compared.
  const [row] = await db.update(runScore).set({ inputs: { reader: "example/reader 1" } }).where(eq(runScore.runId, runId)).returning();
  await db.insert(runScore).values({ ...row, id: undefined, runId: next, score });
}

it("[M.3] the large numbers are those of the analysis and of the positions, each source with its day, and point zero is named once", async () => {
  const given = await scored(5, 2);
  await inGoogle(given);
  const page = await overview(given.id);
  expect(large(page)).toEqual(["Recommendations", "Google top 10", "Score"]);
  const [answers, google] = [(await analysisNow(given.id))!.figures.find(({ name }) => name === "answers_recommended")!.searched, (await phrasesMoved(given.id))!.now];
  const { fraction } = answers as Extract<typeof answers, { state: "known" }>;
  expect(plain(page)).toContain(`Recommendations ${fraction.hits} of ${fraction.of}`);
  expect(plain(page)).toContain(`Google top 10 ${google.hits} of ${google.of} Worse`);
  expect(plain(page)).toContain("Score 60 out of 100");
  // The answers are point zero itself, while Google is read on.
  expect(part(page, "freshness")).toBe(`Answers and score: ${short(noon(14))}. Google: ${short(noon(0))}. ${en.overview.isZero} Google is compared with point zero of ${short(noon(14))}.`);
  expect(part(page, "figure-worse")).toBe(`Google top 10: was 2 of 2, is 1 of 2. ${en.compared.reasonUnknown}`);
  // The website as a source left the first view and stands with its sheet in the table.
  expect(page).toMatch(/data-testid="row-own_cited".*figure=own_cited/);
});

it("[M.3] [E.8] a figure that is held against its own first readings, or against nothing, is not said to be held against point zero", async () => {
  const given = await scored(5, 2);
  await inGoogle(given, true);
  const zero = short(noon(14));
  expect(part(await overview(given.id), "freshness")).toContain(`Google is compared with point zero of ${zero} and partly with its own first readings.`);
  await repeated(given, 50);
  const page = await overview(given.id);
  // The score got worse, and says both numbers and the reason.
  expect(plain(page)).toContain(`Score: was 60 out of 100, is 50. ${en.compared.reasonUnknown}`);
  const said = part(page, "freshness");
  expect(said).toContain(`Compared with point zero of ${zero}, and Google partly with its own first readings.`);
  expect(said.match(/point zero/gi)).toHaveLength(1);
  // Read with another prompt: the answers are not compared, and no word of change stands under them.
  await db.update(answerReading).set({ promptVersion: 2 }).where(eq(answerReading.runId, given.runId));
  const other = plain(await overview(given.id));
  // None out of one assistant is no figure at all, and the table says why it is not compared.
  expect(other).toContain("Recommendations — too few answers Google top 10");
  expect(other).toContain(en.overview.notCompared);
  expect(other).toContain(en.compared.not.reading_differs);
});

it("[E.8] a figure that got worse is said under the large ones also when it is not one of them", async () => {
  const given = await scored(5, 3);
  await inGoogle(given);
  // Three answers cite the website at point zero, and one a week later.
  const cite = (answerId: string) => db.insert(answerSource).values({ answerId, position: 1, url: "https://example.com/", host: "example.com", cited: true });
  for (const { id } of await db.select().from(answer)) await cite(id);
  await repeated(given, 60);
  const [later] = await db.select().from(answer).where(ne(answer.runId, given.runId));
  await cite(later.id);
  const page = await overview(given.id);
  expect(large(page)).not.toContain("Your website as a source");
  expect([...page.matchAll(/<p[^>]*data-testid="figure-worse".*?<\/p>/g)].map(([one]) => plain(one)).join(" ")).toContain("Your website as a source: was 3 of 3, is 1 of 3.");
});

it("the score has its day without a single answer", async () => {
  const { id } = await scored(1, 0, []);
  expect(part(await overview(id), "freshness")).toMatch(/^Answers: no data\. Score: \w+ \d+\./);
});

it("a measurement that was read in part says how much, with its figures and pictures", async () => {
  const { id } = await scored(1, 2);
  const [last] = await db.select().from(answer).where(eq(answer.repetition, 3));
  for (const platform of ["gemini"] as const) for (const repetition of [1, 2, 3]) await db.insert(answer).values({ ...last, id: undefined, platform, repetition });
  const page = await overview(id);
  expect(plain(page)).toContain("answers to buying questions, 3 of 6 read");
  expect(page).toContain('data-testid="answer-funnel"');
  expect(plain(page)).toContain("Recommendations 2 of 3");
});

it("while the measurement is repeated the conclusion says so, and the figures of the last whole one stay with their day", async () => {
  const given = await scored(1);
  const [first] = await db.select().from(run).where(eq(run.id, given.runId));
  await db.update(run).set({ createdAt: noon(14) }).where(eq(run.id, given.runId));
  const [{ id: again }] = await db.insert(run).values({ siteId: given.id, kind: "cycle", status: "running", questionSetId: first.questionSetId }).returning();
  await db.insert(runStep).values({ runId: again, position: 1, key: "ask_chatgpt", platform: "chatgpt", status: "running", startedAt: new Date() });
  const page = await overview(given.id);
  expect(conclusion(page)).toBe(en.score.conclusion.repeating);
  expect(page).toContain(en.runs.background);
  expect(plain(page)).toContain("Recommendations 1 of 3");
  expect(part(page, "freshness")).toMatch(new RegExp(`^Data from ${short(noon(14))}`));
});

it("a measurement that broke leads with its map, and the figures of the last whole one stay", async () => {
  const given = await scored(1);
  const [first] = await db.select().from(run).where(eq(run.id, given.runId));
  await db.update(run).set({ createdAt: noon(14) }).where(eq(run.id, given.runId));
  const [{ id: broken }] = await db.insert(run).values({ siteId: given.id, kind: "cycle", status: "failed", questionSetId: first.questionSetId }).returning();
  await db.insert(runStep).values({ runId: broken, position: 1, key: "ask_chatgpt", platform: "chatgpt", status: "failed", errorCode: "provider_error", startedAt: new Date(), finishedAt: new Date() });
  const page = await overview(given.id);
  expect(plain(page)).toContain("Recommendations 1 of 3");
  expect(part(page, "freshness")).toMatch(new RegExp(`^Data from ${short(noon(14))}`));
});
