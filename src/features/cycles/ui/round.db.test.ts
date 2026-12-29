import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import pl from "../../../../messages/pl.json";
import type { Compared, History, LevelsView, Moved, RoundTask, RoundView } from "@/lib/comparison";
import { db } from "@/platform/db/client";
import { run, site, task } from "@/platform/db/schema";
import { newSite } from "@/test/sites";
import { AlertsAbove, Moves, RoundLine, RoundPage, RoundPanel, roundStep } from "..";

const at = vi.hoisted(() => ({ locale: "en" as "en" | "pl", round: null as unknown, history: null as unknown, levels: null as unknown, alerts: [] as object[], rivals: [] as object[] }));
const about = () => ({ locale: at.locale, messages: at.locale === "en" ? en : (pl as unknown as typeof en), timeZone: "UTC" });
vi.mock("next-intl/server", () => ({ getTranslations: async () => createTranslator(about()), getFormatter: async () => createFormatter(about()) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), notFound: () => { throw new Error("not found"); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/platform/auth/session", () => ({ requireMember: async () => ({ user: { id: "member" } }), requireAdmin: async () => ({}) }));
vi.mock("@/components/toast", () => ({ useToast: () => () => {} }));
// What they say is tested beside them; here it is only shown.
vi.mock("../rounds", () => ({ roundOf: async (_: string, n?: number) => (n && n > 9 ? null : at.round), historyOf: async () => at.history, movesOf: async () => null }));
vi.mock("../rivals", async (original) => ({ ...(await original<typeof import("../rivals")>()), possibleReasons: async () => at.rivals }));
vi.mock("../levels", () => ({ levelsOf: async () => at.levels }));
vi.mock("../alerts", async (original) => ({ ...(await original<typeof import("../alerts")>()), alertsOf: async () => at.alerts }));

beforeEach(async () => {
  Object.assign(at, { locale: "en", round: null, history: null, levels: null, alerts: [], rivals: [] });
  await db.delete(site);
});
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

const DEPS = { compare: async (): Promise<Compared> => ({ state: "unread" }), phrases: async () => null };
async function html(screen: ReactNode) {
  const stream = await renderToReadableStream(createElement(NextIntlClientProvider, about() as unknown as Parameters<typeof NextIntlClientProvider>[0], screen));
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<!--.*?-->/g, "");
}
const plain = (text: string) => text.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const page = async (siteId: string, search: Record<string, string> = {}) => html(await RoundPage({ siteId, search, deps: DEPS, header: (title) => createElement("h1", null, title) }));
/** What is seen before anything is opened. */
const seen = (text: string) => plain(text.replace(/<details(?![^>]*open).*?<\/details>/g, " "));
const primaries = (text: string) => text.match(/ bg-primary text-primary-foreground/g)?.length ?? 0;
const days = (count: number) => new Date(Date.now() + count * 86_400_000);

const NOTHING = { pages: 0, kept: null, google: null, bing: null, bots: null, cited: null };
const moved = (then: number, now: number, side: Moved["side"]): Moved => ({ then: { hits: then, of: 18 }, now: { hits: now, of: 18 }, noise: 0.06, side });
/** A measured site with a round of three tasks and one more that waits. */
async function given(change: Partial<RoundView> = {}, each: (i: number) => Partial<RoundTask> = () => ({})) {
  const { id: siteId } = await newSite("rounds.example", { timeZone: "UTC" });
  await db.insert(run).values({ siteId, kind: "point_zero", status: "done" });
  const rows = await db.insert(task).values(["title", "description", "noindex", "sitemap"].map((matter, i) => ({ siteId, matter, place: `/p${i}`, stage: 3, strength: "medium" as const, impact: 2, effort: "s" as const, owner: "us" as const, area: "content" as const, phase: "F5" as const, isGuess: false, reasons: [] }))).returning();
  const tasks = rows.slice(0, 3).map(({ id }, i): RoundTask => ({ id, closed: null, closedAt: null, move: { metric: "own_cited", question: null, today: { hits: 3, of: 18 }, checkAt: null, isRepeated: true }, moved: null, verdict: null, ...each(i) }));
  const round: RoundView = { number: 1, newest: 1, openedAt: days(-20), closedAt: null, state: "doing", tasks, dueAt: null, isSecondWait: false, held: null, watched: NOTHING, result: null, next: [], ...change };
  at.round = round;
  return { siteId, round, next: rows[3].id };
}
const done = () => ({ closed: "done" as const, closedAt: days(-1) });

it("[E.6] a round to do keeps its three tasks, marks the done ones and begins with the first open one", async () => {
  const { siteId, round } = await given({}, (i) => (i === 0 ? done() : {}));
  const text = await page(siteId);
  expect(plain(text)).toMatch(/Round 1 1 of 3 done\. /);
  expect(text.match(/<ol class="grid divide-y divide-border text-sm">.*?<\/ol>/)![0].match(/<li/g)).toHaveLength(3);
  expect(plain(text)).toContain(en.rounds.closed.done);
  expect(text).toContain(`href="/sites/${siteId}/tasks/${round.tasks[1].id}">Go to task 2<`);
  expect(primaries(text)).toBe(1);
  expect(text).toMatch(/aria-current="step"[^>]*>.*?Tasks/);
});

it("[E.7] a round that waits says until when nothing is to be done, what was seen, and how to know the rest", async () => {
  const due = days(9);
  const { siteId, round } = await given({ state: "waiting", dueAt: due, watched: { pages: 3, kept: { seen: 3, of: 3, at: days(-1) }, google: 2, bing: 0, bots: null, cited: null } }, done);
  const text = await page(siteId);
  const date = createFormatter(about()).dateTime(due, { day: "numeric", month: "long" });
  expect(plain(text)).toContain(`Round 1 No new tasks until ${date}.`);
  expect(plain(text)).toContain("5 of 14 days have passed");
  const watch = plain(text.split('data-testid="watch"')[1].split("</section>")[0]);
  expect(watch).toMatch(/still on the website 3 of 3 .*Google has read the changed pages 2 of 3 .*Bing has the new version of these pages not seen yet .*Connect the server logs to know .*cite these pages not known/);
  expect(primaries(text)).toBe(0);
  expect(await roundStep(siteId, round)).toMatchObject({ said: `No new tasks until ${date}`, isQuiet: true, href: `/sites/${siteId}/round` });
});

it("[E.7] without the rhythm no day is named, and the one button leads to where it is switched on", async () => {
  const { siteId, round } = await given({ state: "waiting", held: "off" }, done);
  const text = await page(siteId);
  expect(plain(text)).toContain(en.rounds.wait.off);
  expect(plain(text)).not.toContain("No new tasks until");
  expect(plain(text)).toContain(en.rounds.road.noDate);
  expect(plain(text)).toContain(en.rounds.watch.noPages);
  expect(text).toContain(`href="/sites/${siteId}/cost"`);
  expect(primaries(text)).toBe(1);
  const panel = await html(await RoundPanel({ siteId, round }));
  expect(panel).toContain(`href="/sites/${siteId}/cost"`);
  expect(primaries(panel)).toBe(1);
  // One that is under way needs nobody, and a day that has passed is not promised again.
  expect(await roundStep(siteId, { ...round, held: "running" })).toMatchObject({ said: en.rounds.wait.running, isQuiet: true });
  expect((await roundStep(siteId, { ...round, held: null, dueAt: days(-1) })).said).not.toContain("No new tasks until");
});

const OK: Compared = { state: "ok", pairs: { shared: 5, of: 6 }, gone: [], figures: [], levels: { found: moved(3, 9, "better"), mentioned: moved(3, 9, "better"), recommended: moved(3, 9, "better"), first: moved(3, 9, "better") }, questions: [], cited: [], wrong: [], domains: [], mentions: [], models: [] };
it("[E.7] a judged round says in one sentence what came of it, each verdict with both numbers, and starts the next one with one button", async () => {
  const verdicts = [{ moved: moved(3, 9, "better"), verdict: { word: "helped" as const } }, { moved: moved(3, 4, "same"), verdict: { word: "no_change" as const } }, { moved: moved(3, 9, "better"), verdict: { word: "unknown" as const, why: "not_cited" as const } }];
  const { siteId, round, next } = await given({ state: "judged", result: { runId: "11111111-1111-4111-8111-111111111111", at: days(-1), before: { at: days(-30), isZero: true, compared: OK }, zero: OK, previous: null } }, (i) => ({ ...done(), ...verdicts[i] }));
  round.next = [next];
  const text = await page(siteId);
  // The verdicts add up: the three figures and what has none are all changes of the round.
  expect(plain(text)).toMatch(/Result of round 1 1 change helped, 1 change has shown nothing yet, 1 without a verdict\. Helped 1 No change 1 Worse 0 Measured/);
  expect(seen(text)).toMatch(/3 of 18 → 9 of 18 .*Helped .*3 of 18 → 4 of 18 .*No change .*Cannot be judged/);
  expect(seen(text)).not.toContain("The figure got better, but no answer");
  expect(plain(text)).toContain("The figure got better, but no answer");
  // Nothing got worse, so what moved in the answers waits to be opened.
  expect(seen(text)).not.toContain(en.compared.level.found);
  expect(seen(text)).not.toContain(en.rounds.road.wait);
  expect(plain(text)).toContain("5 of 6 pairs");
  expect(plain(text)).toContain("it was 6 pp");
  expect(plain(text)).toContain(en.tasks.matter.sitemap.title);
  expect(plain(text)).toContain("Start round 2");
  expect(text).toContain(`href="/sites/${siteId}/runs/11111111-1111-4111-8111-111111111111"`);
  expect(primaries(text)).toBe(1);
  expect(plain(await html(await RoundPanel({ siteId, round })))).toContain("1 change helped, 1 change has shown nothing yet, 1 change cannot be judged.");
  at.locale = "pl";
  expect(plain(await page(siteId))).toContain("1 zmiana pomogła, 1 zmiana jeszcze niczego nie pokazała, 1 bez oceny.");
});

it("[E.7] from round 2 on the note is of the measurement the tasks are held against, and the answers stand against point zero and the one before", async () => {
  const before: Compared = { ...OK, pairs: { shared: 60, of: 60 }, levels: { ...OK.levels, found: moved(8, 9, "same") } };
  const zero: Compared = { ...OK, pairs: { shared: 20, of: 100 } };
  const result = { runId: "11111111-1111-4111-8111-111111111111", at: days(-1), before: { at: new Date("2026-11-03T10:00:00Z"), isZero: false, compared: before }, zero, previous: before };
  const { siteId, round } = await given({ number: 2, newest: 2, state: "judged", result }, () => ({ ...done(), moved: moved(3, 9, "better"), verdict: { word: "helped" } }));
  const parts = async () => {
    const [top, rest] = (await page(siteId)).split('data-testid="moved-answers"');
    const [answers, from] = rest.split(en.overview.whereFrom);
    return [top + from, answers].map(plain);
  };
  const [table, answers] = await parts();
  expect(table).toContain("“Before” is the measurement of Nov 3, 2026.");
  expect(table).toContain("60 of 60 pairs");
  expect(table).not.toContain("20 of 100");
  expect(answers).toMatch(/The website is a source .*Better: it was 3 of 18, now 9 of 18.* against point zero No change, within the noise: it was 8 of 18, now 9 of 18 against the previous measurement/);
  expect(answers).toContain("Against point zero: 20 of 100 pairs");
  expect(answers).toContain("Against the previous measurement: 60 of 60 pairs");
  // Point zero was read by another model: that says nothing about the verdicts above.
  round.result = { ...result, zero: { state: "reading_differs" } };
  const [above, below] = await parts();
  expect(above).not.toContain("Not compared with point zero");
  expect(below).toContain(en.compared.not.reading_differs);
  expect(below).toContain("it was 8 of 18, now 9 of 18");
  round.result = { ...result, previous: { state: "unread" } };
  expect((await parts())[1]).toContain(`Not compared with the previous measurement. ${en.rounds.why.unread}`);
});

it("[E.7] without any verdict there are no three zeros, and a fall that no task tells of is open at once", async () => {
  const fell: Compared = { ...OK, levels: { ...OK.levels, mentioned: moved(9, 3, "worse") } };
  const result = { runId: "11111111-1111-4111-8111-111111111111", at: days(-1), before: { at: days(-30), isZero: true, compared: fell }, zero: fell, previous: null };
  const { siteId, round } = await given({ state: "judged", result }, (i) => ({ ...done(), verdict: i ? { word: "unknown", why: "no_data" } : { word: "too_early" } }));
  const text = seen(await page(siteId));
  expect(text).toContain("It is too early to judge 1 change, 2 changes cannot be judged. Measured");
  expect(text).toMatch(/The firm is mentioned .*Worse: it was 9 of 18, now 3 of 18/);
  // The row of the task says it already.
  round.tasks[0] = { ...round.tasks[0], verdict: { word: "worse" }, moved: moved(9, 3, "worse"), move: { metric: "buying_presence", question: null, today: null, checkAt: null, isRepeated: true } };
  const told = seen(await page(siteId));
  expect(told).toContain("It is worse after 1 change, 2 without a verdict. Helped 0 No change 0 Worse 1");
  expect(told).not.toContain(en.compared.level.mentioned);
});

it("[J.7] a fall names what competitors changed as a possible reason, in the list and on the line; without a fall nothing is said of them", async () => {
  at.rivals = [{ kind: "new_page", firms: ["Serwis Nowak"], at: null, to: days(-1).toISOString() }, { kind: "article", firms: ["Serwis Nowak", "Ekspres Plus"], at: days(-9).toISOString(), to: days(-1).toISOString() }];
  const whole = { then: { hits: 9, of: 18 }, pairs: { shared: 5, of: 5 }, isApart: false };
  at.history = { metric: "buying_presence", points: [{ runId: "a", at: days(-30), ...whole, value: { hits: 9, of: 18 } }, { runId: "b", at: days(-1), ...whole, value: { hits: 3, of: 18 } }], zero: { hits: 9, of: 18 }, noise: 0.06, events: [] } satisfies History;
  const fell: Compared = { ...OK, figures: [{ metric: "buying_presence", basis: "searched", ...moved(9, 3, "worse") }] };
  const resultOf = (compared: Compared) => ({ runId: "11111111-1111-4111-8111-111111111111", at: days(-1), before: { at: days(-30), isZero: true, compared }, zero: compared, previous: null });
  const { siteId, round } = await given({ state: "judged", result: resultOf(fell) }, () => ({ ...done(), verdict: { word: "unknown", why: "no_data" } }));
  const text = await page(siteId);
  const list = plain(text.split('data-testid="possible-reasons"')[1].split("</section>")[0]);
  expect(list).toMatch(/Possible reason Serwis Nowak: a new page in the sitemap noticed \w+ \d+ Serwis Nowak and Ekspres Plus: a new article in the press \w+ \d+ /);
  expect(list).toContain("We do not know whether they have to do with the result.");
  expect(plain(text)).toContain("possible reason: Serwis Nowak: a new page");
  expect(text).toContain(`href="/sites/${siteId}/competitors"`);
  round.result = resultOf(OK);
  expect(plain(await page(siteId)).toLowerCase()).not.toContain("possible reason");
  // A task that got worse is a fall too.
  round.tasks[0] = { ...round.tasks[0], moved: moved(9, 3, "worse"), verdict: { word: "worse" } };
  expect(await page(siteId)).toContain("possible-reasons");
});

it("[E.6] a round that waits a second time says at once that it is too early, on its page and on the overview", async () => {
  const { siteId, round } = await given({ state: "waiting", dueAt: days(9), isSecondWait: true }, (i) => (i ? { closed: "dismissed", closedAt: days(-9) } : { ...done(), verdict: { word: "too_early" } }));
  for (const text of [await page(siteId), await html(await RoundPanel({ siteId, round }))]) {
    expect(plain(text)).toContain(en.rounds.wait.again);
    expect(text.replace(/<details.*?<\/details>/g, "")).toContain(en.rounds.wait.again);
  }
  expect((await page(siteId)).match(new RegExp(`>${en.rounds.verdict.too_early}<`, "g"))).toHaveLength(1);
});

it("[E.7] a round of dismissed tasks has nothing to judge; an earlier round starts none, and one that never was is not found", async () => {
  const { siteId, next, round } = await given({ state: "judged" }, () => ({ closed: "dismissed", closedAt: days(-1) }));
  const text = plain(await page(siteId));
  expect(text).toContain(en.rounds.result.nothing);
  expect(text.match(/Not judged/g)).toHaveLength(3);
  // Nothing was changed, so no figure lacks its data, and nobody waited.
  expect(text).not.toContain(en.audit.noData);
  expect(text).not.toContain("14 days");
  expect(text).toContain(en.rounds.result.noNext);
  Object.assign(round, { newest: 2, next: [next] });
  const earlier = await page(siteId, { n: "1" });
  expect(plain(earlier)).not.toContain("Start round");
  expect(earlier).toContain(`href="/sites/${siteId}/round">Round 2<`);
  await expect(page(siteId, { n: "10" })).rejects.toThrow("not found");
  at.round = null;
  expect(plain(await page(siteId))).toContain(en.rounds.empty);
});

it("[E.9] shows the course against point zero with its events, and levels, best score and milestones with their proof", async () => {
  const { siteId } = await given();
  const whole = { then: { hits: 3, of: 18 }, pairs: { shared: 5, of: 5 }, isApart: false };
  const history: History = { metric: "answers_recommended", points: [{ runId: "a", at: days(-60), ...whole, value: { hits: 3, of: 18 } }, { runId: "b", at: days(-30), ...whole, value: null, then: null }, { runId: "c", at: days(-1), ...whole, value: { hits: 9, of: 18 } }], zero: { hits: 3, of: 18 }, noise: 0.06, events: [{ at: days(-59), kind: "round", number: 1 }, { at: days(-31), kind: "model", platforms: ["chatgpt"] }] };
  const level = (stage: 1 | 2 | 3 | 4 | 5) => ({ stage, now: 3, zero: 3, previous: null, sinceZero: "same" as const, sincePrevious: null, differs: null, isWon: true, lost: null, missing: [] });
  const levels: LevelsView = { levels: [{ ...level(1), now: 2, isWon: false, lost: { at: days(-1), why: ["noindex"] } }, level(2), { ...level(3), now: null, isWon: false }, { ...level(4), now: 1, isWon: false, missing: ["title"] }, level(5)], score: { now: 61, zero: 50, previous: null, sinceZero: "better", sincePrevious: null, differs: null, best: { score: 70, at: days(-30) } }, milestones: [{ key: "cited", at: days(-60), isFromStart: true, href: "/proof" }] };
  Object.assign(at, { history, levels });
  const text = await page(siteId);
  expect(plain(text)).toContain(`From point zero to today: ${en.metrics.answers_recommended.name}`);
  expect(plain(text)).toContain("50% (9 of 18 answers)");
  expect(plain(text)).toContain("point zero 3/18");
  expect(plain(text)).toMatch(/Lost on [^:]+: /);
  expect(plain(text).split("Lost on ")[1]).toContain(`: ${en.audit.checks.noindex.name}`);
  expect(plain(text)).toContain(en.levels.unread);
  expect(plain(text)).toContain(`To win it: ${en.audit.checks.title.name}`);
  expect(plain(text)).toContain("Best score: 70 of 100");
  expect(plain(text)).toMatch(/First citation of your website , so from the start/);
  expect(text).toContain('href="/proof"');
  // Over a part of the pairs the number says what point zero had in them, and where that is another share it is off the line.
  const part = { runId: "c", at: days(-1), value: { hits: 5, of: 5 }, then: { hits: 5, of: 5 }, pairs: { shared: 5, of: 10 } };
  at.history = { ...history, points: [history.points[0], { ...part, isApart: false }] };
  expect(plain(await page(siteId))).toContain("100% (5 of 5 answers); compared over 5 of 10 pairs, where point zero had 5 of 5");
  at.history = { ...history, points: [history.points[0], { ...part, isApart: true }] };
  const apart = plain(await page(siteId));
  expect(apart).toContain("not on the line, because only 5 of 10 pairs can be compared: in them 5 of 5 at point zero, 5 of 5 now");
  expect(apart).not.toContain("100%");
  // With point zero alone there is no course to draw.
  at.history = { ...history, points: history.points.slice(0, 1) };
  expect(await page(siteId)).not.toContain("round-chart");
});

it("[E.6] [E.7] beside the figures a round is one line: how many tasks are done, or the day of its result, and no day that is not certain", async () => {
  const { siteId, round } = await given({}, (i) => (i === 0 ? done() : i === 1 ? { closed: "dismissed", closedAt: days(-1) } : {}));
  const line = async (more: Partial<RoundView> = {}) => plain(await html(await RoundLine({ siteId, round: { ...round, ...more } }))).trim();
  const day = (at: Date) => createFormatter(about()).dateTime(at, { day: "numeric", month: "short", timeZone: "UTC" });
  // A task that was dismissed is not done.
  expect(await line()).toBe("Round 1: 1 of 3 done");
  expect(await html(await RoundLine({ siteId, round }))).toContain(`href="/sites/${siteId}/round"`);
  expect(await line({ state: "waiting", dueAt: days(9) })).toBe(`Result: ${day(days(9))}`);
  for (const more of [{ dueAt: days(-1) }, { dueAt: days(9), held: "paused" as const }, { held: "off" as const }]) expect(await line({ state: "waiting", ...more })).toBe("Round 1: 1 of 3 done");
  expect(await line({ state: "judged", result: { runId: "a", at: days(-2), before: { at: days(-30), isZero: true, compared: OK }, zero: OK, previous: null } })).toBe(`Result: ${day(days(-2))}`);
  at.locale = "pl";
  expect(await line()).toBe("Runda 1: 1 z 3 zrobione");
});

it("[E.7] the panel of a round that waits or is judged has one button at most, says the day once and why closed", async () => {
  const { siteId, round } = await given({ state: "waiting", dueAt: days(9) }, done);
  const waits = await html(await RoundPanel({ siteId, round }));
  expect(primaries(waits)).toBe(0);
  // The heading says the day, so no line repeats it; a round that is held says so in its line.
  expect(waits).not.toContain("round-line");
  expect(await html(await RoundPanel({ siteId, round: { ...round, held: "paused" } }))).toContain("round-line");
  expect(waits).not.toContain("round-road");
  expect(waits).toMatch(new RegExp(`<details[^>]*><summary[^>]*>${en.rounds.wait.whyWait}</summary>`));
  expect(plain(waits.split("<details")[1])).toContain(en.rounds.wait.why);
  expect(primaries(await html(await RoundPanel({ siteId, round: { ...round, state: "judged" } })))).toBe(1);
});

it("[M.4] a task names the figure it should move, its value today and the day of the check, or that nothing checks it", async () => {
  const { siteId } = await given();
  const move = { metric: "answers_recommended" as const, question: "Who repairs coffee machines?", today: { hits: 3, of: 18 }, checkAt: new Date("2026-12-14T06:00:00Z"), isRepeated: true };
  const said = async (more: Partial<Omit<typeof move, "checkAt" | "today">> & { checkAt?: null; today?: null }) => plain(await html(await Moves({ siteId, move: { ...move, ...more } })));
  expect(await said({})).toMatch(/3 of 18 today\. .*Who repairs coffee machines\? We check on December 14\./);
  expect(await said({ checkAt: null })).toContain(en.rounds.moves.after);
  expect(await said({ checkAt: null, isRepeated: false })).toContain(en.rounds.moves.off);
  expect(await said({ today: null })).toContain("no data today");
  expect(await Moves({ siteId, move: null })).toBeNull();
  // In short too it says when the number is of one question alone, or it would contradict the figure of all of them.
  const short = plain(await html(await Moves({ siteId, move, isShort: true })));
  expect(short).toMatch(/3 of 18 today\. .*Who repairs coffee machines\?/);
  expect(short).not.toContain("We check");
});

it("[F9.1] what assistants do worse stands above the tasks with its name, and no alert takes no room", async () => {
  const { siteId } = await given();
  expect(await AlertsAbove({ siteId, deps: DEPS })).toBeNull();
  at.alerts = [{ code: "change" }, { code: "presence_down" }];
  const text = plain(await html(await AlertsAbove({ siteId, deps: DEPS })));
  expect(text).toContain(en.changes.alert.presence_down);
  expect(text).toContain("Alerts to look at: 2");
});
