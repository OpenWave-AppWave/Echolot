import { eq } from "drizzle-orm";
import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import en from "../../../../../../../messages/en.json";
import pl from "../../../../../../../messages/pl.json";
import type { Compared, FigureMoved } from "@/lib/comparison";
import { db } from "@/platform/db/client";
import { answer, answerReading, answerSource, answerStatement, fact, firm, page, panelConfirmation, question, questionSet, run, type RunKind, runPlatform, runScore, type RunStatus, runStep, site, siteProbe, siteSource, task, topicAnswer } from "@/platform/db/schema";
import { asked, newMember, newSite } from "@/test/sites";
import { GET } from "@/app/api/sites/[id]/runs/[runId]/brief/route";
import { nextTask, SiteResult } from "@/features/score-report";
import ReportPage from "./page";

// The top of every page of a site is not printed and is no part of the report.
vi.mock("../../header", () => ({ Header: () => null }));
const at = vi.hoisted(() => ({ locale: "en" as "en" | "pl", member: "member" as string | null }));
const about = () => ({ locale: at.locale, messages: at.locale === "en" ? en : (pl as unknown as typeof en), timeZone: "Europe/Warsaw" });
vi.mock("next-intl/server", () => ({ getTranslations: async (namespace?: "report") => createTranslator({ ...about(), namespace }), getFormatter: async () => createFormatter(about()), getLocale: async () => at.locale }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/", notFound: () => { throw new Error("not found"); } }));
vi.mock("@/platform/auth/session", () => ({ requireMember: async () => ({ user: { id: "member" } }), memberOrNull: async () => at.member && { user: { id: at.member } } }));
// What it counts is tested beside it; here only its words are shown.
const against = vi.hoisted(() => ({ compared: null as unknown }));
vi.mock("@/features/answers/server", async (original) => ({ ...(await original<typeof import("@/features/answers/server")>()), compare: async () => against.compared }));
beforeEach(async () => {
  at.locale = "en";
  at.member = "member";
  await db.delete(site);
});
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

async function html(id: string, runId: string) {
  const page: ReactNode = await ReportPage({ params: Promise.resolve({ id, runId }) });
  const stream = await renderToReadableStream(createElement(NextIntlClientProvider, about() as unknown as Parameters<typeof NextIntlClientProvider>[0], page));
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<!--.*?-->/g, "");
}
const plain = (text: string) => text.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const report = async (id: string, runId: string) => plain(await html(id, runId));
/** The words of one section. */
const section = async (id: string, runId: string, name: string) => plain((await html(id, runId)).split(`data-testid="${name}"`)[1].split("<section data-testid=")[0].split("</section>")[0]);

const LONG = `Example naprawia ekspresy za 199 zł, ${"żółta jaźń i gęś, ".repeat(40)}koniec`;
const STAGES = [1, 2, 3, 4, 5].map((stage) => ({ stage, points: stage === 3 ? 1 : 2, verdict: "partial", decided: stage === 5 ? [{ code: "process_shown", state: "wrong", routes: [], details: { proposed: "process" }, rawId: null }] : [], missing: stage === 3 ? ["title"] : [], unread: [] }));
type Given = { kind?: RunKind; status?: RunStatus; isScored?: boolean; isAnswered?: boolean; quote?: string; basket?: "buying" | "brand" };
/** A point zero with one question, a buying one unless said otherwise, answered three times by one assistant and never by another. */
async function measured({ kind = "point_zero", status = "done", isScored = true, isAnswered = true, quote = "Example naprawia ekspresy za 199 zł", basket = "buying" }: Given = {}) {
  const by = await newMember();
  const { id } = await newSite("example.com", { brand: "Example", city: "Kraków", services: ["Naprawa"], confirmedAt: new Date(), confirmedBy: by });
  const [set] = await db.insert(questionSet).values({ siteId: id, version: 1 }).returning();
  const [one] = await db.insert(question).values({ ...(await asked(id, set.id, 1, "Kto naprawi ekspres?")), basket }).returning();
  await db.update(questionSet).set({ approvedAt: new Date(), approvedBy: by }).where(eq(questionSet.id, set.id));
  await db.insert(firm).values({ siteId: id, name: "Rywal", host: "rywal.example", reason: "seen" });
  const [{ id: runId }] = await db.insert(run).values({ siteId: id, kind, status, questionSetId: set.id }).returning();
  await db.insert(runPlatform).values((["chatgpt", "gemini"] as const).map((platform) => ({ runId, platform, state: "ready" as const, language: "pl", country: "PL", city: "Kraków" })));
  for (const repetition of isAnswered ? [1, 2, 3] : []) {
    const text = repetition === 1 ? `Polecam Rywal, a potem Example z Krakowa. ${quote}` : "Polecam Rywal.";
    const [{ id: answerId }] = await db.insert(answer).values({ siteId: id, runId, questionId: one.id, platform: "chatgpt", origin: "app", repetition, attempt: 1, state: "valid", basis: "searched", text, language: "pl", answeredAt: new Date() }).returning();
    await db.insert(answerSource).values({ answerId, position: 1, url: "https://rywal.example/", host: "rywal.example", title: null, cited: true });
    const [{ id: readingId }] = await db.insert(answerReading).values({ siteId: id, answerId, runId, model: "example/reader", promptVersion: 1, madeWith: "one", refused: false, treatment: repetition === 1 ? "described" : "not_named", quote: null, recommended: [{ name: "Rywal", quote: "Rywal" }, ...(repetition === 1 ? [{ name: "Example", quote: "Example" }] : [])] }).returning();
    if (repetition === 1) await db.insert(answerStatement).values({ readingId, position: 1, type: "price", quote, value: "199 zł", priceOf: "firm", verdict: "stale" });
  }
  await db.insert(topicAnswer).values({ runId, topicId: one.topicId, state: "no", missing: "cena", model: "example/reader", promptVersion: 1 });
  if (isScored) await db.insert(runScore).values({ siteId: id, runId, version: 1, rulesVersion: 1, score: 61, stages: STAGES, gate: [], inputs: { businessType: "national_service", citedOn: 0, notChecked: ["real_bot_access"] } });
  const reasons = [{ code: "title", stage: 3, details: {}, evidence: "confirmed" as const, tool: "read_website" as const, measuredAt: new Date().toISOString(), rawResponseId: null }];
  const work = { siteId: id, stage: 3, strength: "strong", impact: 3, effort: "s", owner: "us", area: "content", phase: "F5", isGuess: false, reasons } satisfies Partial<typeof task.$inferInsert>;
  await db.insert(task).values([{ ...work, matter: "title", place: "/otwarte" }, { ...work, matter: "title", place: "/zrobione", state: "done", doneHow: "seen", doneAt: new Date() }, { ...work, matter: "title", place: "/odrzucone", state: "dismissed" }, { ...work, matter: "title", place: "/zniknelo", goneAt: new Date() }]);
  return { id, runId };
}

describe("[W8c] the report of point zero", () => {
  it("has its sections in the order of the method, under one title with its date and parameters", async () => {
    const { id, runId } = await measured();
    const text = await html(id, runId);
    const titles = [...text.matchAll(/<h2[^>]*>(.*?)<\/h2>/g)].map(([, title]) => plain(title).trim());
    expect(titles).toEqual(["Assistants recommend the firm in 1 of 3 buying answers.", en.overview.funnel.title, en.score.stages, "Contents", "The result in three sentences", "Score and five stages", "What the assistants answer", "Map of questions", "Wrong facts about the firm", en.analysis.sources, en.audit.compare.title, "Plan", "What we did not check", "Method and limits"]);
    expect([...text.matchAll(/<h1[^>]*>(.*?)<\/h1>/g)].map(([, title]) => plain(title).trim())).toEqual(["Audit zero"]);
    // The contents lead to every part under the first page, each by its own title.
    const entries = [...text.split('data-testid="report-contents"')[1].split("</nav>")[0].matchAll(/href="#([^"]+)"[^>]*>([^<]+)</g)];
    expect(entries.map(([, , title]) => plain(title))).toEqual(titles.slice(4));
    for (const [, id, title] of entries) expect(plain(text.split(` id="${id}"`)[1].match(/<h2[^>]*>(.*?)<\/h2>/)![1])).toBe(plain(title));
    for (const said of ["Kraków, Poland", "Polish", "ChatGPT; Gemini", "61"]) expect(plain(text)).toContain(said);
    expect(text).not.toMatch(/AppWave|<select|<textarea/);
  });

  it("says first how often the firm is recommended, with three figures of this run, and denies nothing after one question", async () => {
    const { id, runId } = await measured();
    const first = async () => plain((await html(id, runId)).split('data-testid="report-first"')[1].split('data-testid="report-contents"')[0]);
    const text = await first();
    expect(text).toMatch(/recommend the firm in 1 of 3 buying answers\. Recommendations 1 of 3 Your website as a source — too few answers Score 61 out of 100/);
    expect(text).toContain(en.score.stages);
    // None of three answers to one question is no denial, neither in the sentence nor in the figure or the way.
    await db.update(answerReading).set({ recommended: [] });
    const none = await first();
    expect(none).toContain("Too few answers to say how often assistants recommend the firm. Recommendations — too few answers");
    expect(none).not.toMatch(/\b0 of/);
    await db.delete(answerReading);
    expect(await first()).toContain("It is not known yet whether assistants recommend the firm. Recommendations — answers not read yet");
  });

  it("names a kind of task once in the plan, with every place under it", async () => {
    const { id, runId } = await measured();
    await db.update(task).set({ goneAt: null, state: "open", doneHow: null, doneAt: null });
    const text = plain((await html(id, runId)).split('data-testid="report-plan"')[1].split('data-testid="report-not-checked"')[0]);
    for (const place of ["/otwarte", "/zrobione", "/odrzucone", "/zniknelo"]) expect(text).toContain(place);
    expect(text).toContain("4 pages");
    // What is true of all four is said once.
    expect(text.match(/Confirmed: /g)).toHaveLength(1);
  });

  it("leads to the rest of the sources only while their page shows this run", async () => {
    const { id, runId } = await measured();
    const [first] = await db.select().from(answer).where(eq(answer.runId, runId)).limit(1);
    await db.insert(answerSource).values(Array.from({ length: 20 }, (_, i) => ({ answerId: first.id, position: i + 2, url: `https://s${i}.example/`, host: `s${i}.example`, title: null, cited: true })));
    const rest = `/sites/${id}/ai/cited?list=all`;
    const text = await html(id, runId);
    expect(plain(text)).toContain("Showing 20 of 21 sources.");
    expect(text).toContain(rest);
    await db.insert(run).values({ siteId: id, kind: "trial", status: "done", questionSetId: (await db.select().from(run).where(eq(run.id, runId)))[0].questionSetId, createdAt: new Date(Date.now() + 60_000) });
    const later = await html(id, runId);
    expect(plain(later)).toContain("Showing 20 of 21 sources.");
    expect(later).not.toContain(rest);
  });

  it("leads with recommendation and first place, and with mentions last", async () => {
    const { id, runId } = await measured();
    const text = await section(id, runId, "report-answers");
    const order = (["answers_recommended", "answers_first", "facts_correct", "buying_presence"] as const).map((name) => text.indexOf(en.metrics[name].name));
    expect(order).toEqual(order.toSorted((a, b) => a - b));
    expect(order[0]).toBeGreaterThan(0);
    // Who is recommended instead never names the firm itself, and a platform without an answer has no data, not a zero.
    expect(text).toContain("Who else is recommended");
    expect(text).toMatch(/ChatGPT recommends: 1 of 3 Rywal: 3 of 3 Gemini no data missing: 3 no data/);
  });

  it("quotes a wrong statement beside its verdict, and cuts a very long one at a word", async () => {
    const { id, runId } = await measured({ quote: LONG });
    const text = await section(id, runId, "summary");
    expect(text).toContain("ChatGPT says:");
    expect(text).not.toContain("word for word");
    expect(text).toContain("żółta jaźń i gęś");
    expect(text).toContain("The quote is cut.");
    expect(text).not.toContain("koniec");
    expect(await section(id, runId, "report-claims")).toContain("Out of date");
  });

  it("plans the tasks as they are now, without the dismissed and the gone ones, each with its evidence and phase", async () => {
    const { id, runId } = await measured();
    const text = await html(id, runId).then((all) => plain(all.split('data-testid="report-plan"')[1].split('data-testid="report-not-checked"')[0]));
    for (const said of ["Quick wins, up to 2 weeks", "Foundation, up to 6 weeks", "Ongoing work", "/otwarte", "/zrobione", "To do", "Done", `Confirmed: ${en.audit.checks.title.name}`, "Code of the website"]) expect(text, said).toContain(said);
    expect(text).not.toMatch(/odrzucone|zniknelo/);
  });

  it("[R.10] always says what was not checked and which access to ask for", async () => {
    const { id, runId } = await measured();
    const text = await html(id, runId).then((all) => plain(all.split('data-testid="report-not-checked"')[1].split('data-testid="report-method"')[0]));
    expect(text).toContain(en.audit.checks.real_bot_access.name);
    for (const { name } of Object.values(en.report.access)) expect(text).toContain(name.replaceAll("&", "&amp;"));
  });

  it.each(["en", "pl"] as const)("[R.10] in %s says of a connected source that its data was not read, and no longer asks for it", async (locale) => {
    const { id, runId } = await measured();
    await db.insert(siteSource).values({ siteId: id, kind: "gsc", state: "connected" });
    at.locale = locale;
    const words = (locale === "en" ? en : (pl as unknown as typeof en)).report;
    const unread = words.connectedUnread.replace("{name}", words.access.search_console.name);
    const text = await html(id, runId).then((all) => plain(all.split('data-testid="report-not-checked"')[1].split('data-testid="report-method"')[0]));
    expect(text).toContain(unread);
    expect(text).not.toContain(words.access.search_console.what);
    expect(text).toContain(words.access.ga4.what);
    const brief = await (await GET(new Request("http://localhost"), { params: Promise.resolve({ id, runId }) })).text();
    expect(brief).toContain(`### ${words.notRead}\n\n- ${unread}`);
    expect(brief).not.toContain(words.access.search_console.what);
  });

  it.each(["en", "pl"] as const)("[P.4] in %s lists the settings of panels nobody confirmed, in the report and in the brief", async (locale) => {
    const { id, runId } = await measured();
    await db.insert(panelConfirmation).values({ siteId: id, setting: "cloudflare", by: await newMember() });
    at.locale = locale;
    const { settings } = (locale === "en" ? en : (pl as unknown as typeof en)).panels;
    const text = await html(id, runId).then((all) => plain(all.split('data-testid="report-not-checked"')[1].split('data-testid="report-method"')[0]));
    const brief = await (await GET(new Request("http://localhost"), { params: Promise.resolve({ id, runId }) })).text();
    for (const said of [text, brief]) {
      for (const { name } of [settings.gsc_ai, settings.ga4, settings.listings, settings.wikidata]) expect(said).toContain(name);
      expect(said).toContain(locale === "en" ? "How it should be: " : "Tak powinno być: ");
      expect(said).toContain(`${settings.cloudflare.name}`);
      expect(said).toContain(locale === "en" ? "the app does not check it" : "aplikacja tego nie sprawdza");
      expect(said).not.toContain(settings.cloudflare.what);
    }
  });

  it("gives the evidence of a stage in words, never as a code", async () => {
    const { id, runId } = await measured();
    expect(await section(id, runId, "report-score")).toContain(`${en.audit.details.proposed}: ${en.audit.elements.process}`);
  });

  it("holds each question of the run in five columns", async () => {
    const { id, runId } = await measured();
    expect(await section(id, runId, "report-map")).toMatch(/Kto naprawi ekspres\? Not answered 1 of 3 answers rywal\.example: 3 of 3 none/);
  });

  it("says who else is recommended: nobody else when only we are, and nobody when nobody is", async () => {
    const { id, runId } = await measured();
    await db.update(answerReading).set({ recommended: [{ name: "Example", quote: "Example" }] }).where(eq(answerReading.treatment, "described"));
    await db.update(answerReading).set({ recommended: [] }).where(eq(answerReading.treatment, "not_named"));
    expect(await section(id, runId, "report-answers")).toMatch(/ChatGPT recommends: 1 of 3 nobody else Gemini/);
    await db.update(answerReading).set({ recommended: [] });
    expect(await section(id, runId, "report-answers")).toMatch(/ChatGPT recommends: 0 of 3 nobody Gemini/);
    // A question about the firm counts who describes it, which is no recommendation.
    await db.delete(site);
    const brand = await measured({ basket: "brand" });
    await db.update(answerReading).set({ recommended: [] });
    expect(await section(brand.id, brand.runId, "report-answers")).toMatch(/ChatGPT describes: 1 of 3 nobody Gemini/);
  });

  it("counts the first sentence as the figures do, and leaves out nothing without saying so", async () => {
    const { id, runId } = await measured();
    expect(await section(id, runId, "summary")).toContain("Assistants recommend the firm in 1 of 3 answers to buying questions. They name it in 1 of these 3 answers.");
    await db.delete(answerReading).where(eq(answerReading.treatment, "described"));
    const text = await section(id, runId, "summary");
    expect(text).toContain("Too few answers to buying questions could be counted to say how often assistants recommend the firm. Counted: 2.");
    expect(text).toContain("None of the answers that could be counted speaks of the firm, so there is nothing to quote. Counted: 2.");
    expect(text).toContain("Answers left out: unread: 1.");
    expect(text).not.toMatch(/recommend the firm in/);
  });

  it("the third sentence speaks of now, with the points of point zero", async () => {
    const { id, runId } = await measured();
    expect(await section(id, runId, "summary")).toMatch(/The first task now: “.*” \(\/otwarte\)\. It belongs to stage 3, “Open to bots”, which had 1 of 3 points at point zero\./);
  });

  it("tasks that wait behind a shut funnel are said to wait, not to be missing", async () => {
    const { id, runId } = await measured();
    const shut = STAGES.map((one) => (one.stage === 3 ? { ...one, points: 0 } : one));
    await db.update(runScore).set({ stages: shut }).where(eq(runScore.runId, runId));
    await db.update(task).set({ stage: 4 });
    const text = await section(id, runId, "summary");
    expect(text).toContain("1 task of stages 4 and 5 will come later. First the website has to be in Google and let the bots in.");
    expect(text).not.toContain(en.report.noTask);
    await db.update(task).set({ state: "dismissed" }).where(eq(task.state, "open"));
    expect(await section(id, runId, "summary")).toContain(en.report.noTask);
  });

  it("a guess is never printed as evidence, and a confirmed reason comes before it", async () => {
    const { id, runId } = await measured();
    const flaw = (code: string, state: string, rawId: string | null = null) => ({ code, state, routes: [], details: {}, rawId });
    const decide = (...decided: object[]) => db.update(runScore).set({ stages: STAGES.map((one) => (one.stage === 3 ? { ...one, decided } : one)) }).where(eq(runScore.runId, runId));
    await decide(flaw("noindex", "maybe"));
    expect(await section(id, runId, "report-score")).toContain(`To confirm: ${en.audit.checks.noindex.name}`);
    // Without the raw response behind it, what code found is still to be confirmed.
    await decide(flaw("title", "wrong"));
    expect(await section(id, runId, "report-score")).not.toContain("Confirmed:");
    await decide(flaw("noindex", "maybe"), flaw("title", "wrong", crypto.randomUUID()));
    expect(await section(id, runId, "report-score")).toContain(`Confirmed: ${en.audit.checks.title.name}`);

    const reason = (code: string, evidence: "confirmed" | "hypothesis") => ({ code, stage: 3, details: {}, evidence, tool: "read_website" as const, measuredAt: new Date().toISOString(), rawResponseId: null });
    const plan = async () => plain((await html(id, runId)).split('data-testid="report-plan"')[1].split('data-testid="report-not-checked"')[0]);
    await db.update(task).set({ reasons: [reason("noindex", "hypothesis")] });
    expect(await plan()).toContain(`To confirm: ${en.audit.checks.noindex.name}`);
    expect(await plan()).not.toContain("Confirmed:");
    await db.update(task).set({ reasons: [reason("noindex", "hypothesis"), reason("title", "confirmed")] });
    expect(await plan()).toContain(`Confirmed: ${en.audit.checks.title.name}`);
  });

  it("keeps what is incomplete or about another firm apart from the wrong facts", async () => {
    const { id, runId } = await measured();
    const [{ readingId }] = await db.select({ readingId: answerStatement.readingId }).from(answerStatement);
    await db.update(answerStatement).set({ verdict: "correct", unchecked: null });
    await db.insert(answerStatement).values((["incomplete", "collision"] as const).map((verdict, i) => ({ readingId, position: i + 2, type: "price" as const, quote: "Polecam Rywal", value: `fakt ${verdict}`, priceOf: "firm" as const, verdict })));
    const text = plain((await html(id, runId)).split('data-testid="report-claims"')[1].split('data-testid="report-sources"')[0]);
    expect(text).toContain("The checked facts agree with the register: 1.");
    expect(text).toMatch(/Incomplete, or about another firm .*fakt collision.*fakt incomplete/);
  });

  it("[R.10] names the assistants that were not asked, the answers nobody read and the stages without points", async () => {
    const { id, runId } = await measured();
    const unseen = async () => plain((await html(id, runId)).split('data-testid="report-not-checked"')[1].split('data-testid="report-method"')[0]);
    await db.insert(runPlatform).values({ runId, platform: "perplexity", state: "not_asked", reason: "language_not_supported", language: "pl" });
    await db.delete(answerReading).where(eq(answerReading.treatment, "described"));
    await db.update(runScore).set({ score: null, stages: STAGES.map((one) => (one.stage === 2 ? { ...one, points: null } : one)) });
    const text = await unseen();
    for (const said of [`Perplexity: not asked. Reason: ${en.runs.reasons.language_not_supported}.`, "Gemini: answers that did not come, 3 of 3.", "ChatGPT: answers that nobody read, 1 of 3.", "Claude: not asked.", "Stage 2: Among the candidates"]) expect(text, said).toContain(said);
    await db.delete(runScore);
    expect(await unseen()).toContain(en.report.nothingScored);
  });

  it("the method says only what happened in this run", async () => {
    const { id, runId } = await measured();
    const method = async () => plain((await html(id, runId)).split('data-testid="report-method"')[1]);
    const before = await method();
    expect(before).toContain("Collected through DataForSEO: the answers.");
    expect(before).toContain("Answers read: 3 of 3, by the model example/reader, instruction version 1.");
    for (const never of [en.report.reread, en.report.fromMemory, en.report.limit.bots, "the search results", "the walk through"]) expect(before).not.toContain(never);
    await db.insert(runStep).values(["read_google", "crawl_site", "reread_site", "probe_site"].map((key, position) => ({ runId, key, position, status: "done" as const })));
    await db.insert(runPlatform).values({ runId, platform: "claude_memory", state: "ready", language: "pl" });
    const after = await method();
    for (const said of ["Collected through DataForSEO: the answers, the search results, and the walk through the website.", en.report.reread, en.report.fromMemory, en.report.limit.bots]) expect(after, said).toContain(said);
    await db.delete(answerReading);
    expect(await method()).toContain(en.report.noReader);
  });

  it("without competitors, answers or a score says why, and never a zero", async () => {
    const { id, runId } = await measured({ status: "partial", isScored: false, isAnswered: false });
    await db.insert(siteProbe).values({ siteId: id, runId, kind: "content", address: "answers", facts: { valid: 0, read: 0, wrong: 0, ownCited: 0, searched: 0, onSite: [], disagreements: 0 }, at: new Date() });
    const text = await report(id, runId);
    for (const said of [en.report.partial, en.report.noScore, en.analysis.noAnswers, en.audit.compare.noAnswers, en.report.accessTitle]) expect(text, said).toContain(said);
    expect(text).not.toMatch(/\b0 of [1-9]\d* answers to/);
  });
});

it("[W8c] is there only for a point zero of this site that ended", async () => {
  const { id, runId } = await measured();
  const { id: other } = await newSite("example.pl");
  await expect(html(other, runId)).rejects.toThrow("not found");
  await expect(html(id, crypto.randomUUID())).rejects.toThrow("not found");
  await expect(html(id, "x")).rejects.toThrow("not found");
  const [trial] = await db.insert(run).values({ siteId: id, kind: "trial", status: "done" }).returning();
  await expect(html(id, trial.id)).rejects.toThrow("not found");
  for (const [status, said] of [["running", en.report.running], ["failed", en.report.failed]] as const) {
    await db.update(run).set({ status }).where(eq(run.id, runId));
    const text = await report(id, runId);
    expect(text).toContain(said);
    expect(text).not.toContain(en.report.method);
  }
});

it.each(["en", "pl"] as const)("[R.13] in %s says where assistants search only as their makers document it", async (locale) => {
  at.locale = locale;
  const { id, runId } = await measured();
  const text = plain((await html(id, runId)).split('data-testid="engines"')[1].split("</section>")[0]);
  const [chatgpt] = text.match(/ChatGPT: .*?Edu\./)!;
  expect(chatgpt).toContain("third-party search providers");
  expect(chatgpt).toContain("OAI-SearchBot");
  expect(chatgpt).toMatch(locale === "en" ? /not documented by OpenAI/ : /OpenAI nie dokumentuje/);
  expect(chatgpt).toMatch(/ChatGPT Enterprise (and|i) Edu/);
  for (const said of ["Brave Search", "Perplexity", "API", "2026"]) expect(text).toContain(said);
  expect(text).toMatch(/Copilot[^.]*Bing/);
});

it("[A.DoD] the report holds the definition of done, and verifies only what was seen", async () => {
  const { id, runId } = await measured();
  const text = await html(id, runId).then((all) => plain(all.split('data-testid="done-list"')[1].split("</section>")[0]));
  for (const name of Object.values(en.report.done.item)) expect(text).toContain(name);
  expect(text.split(en.report.done.help)[1].match(/Not verified|Needs access|Verified/g)!.filter((state) => state === "Verified")).toHaveLength(1);
});

const brief = (id: string, runId: string) => GET(new Request("http://localhost/"), { params: Promise.resolve({ id, runId }) });

it("[C3] gives the brief as a file, to a member, for an ended point zero of this site", async () => {
  at.locale = "pl";
  const { id, runId } = await measured();
  const answered = await brief(id, runId);
  expect(answered.status).toBe(200);
  expect(Object.fromEntries(answered.headers)).toMatchObject({ "content-type": "text/markdown; charset=utf-8", "cache-control": "no-store", "content-disposition": expect.stringMatching(/^attachment; filename="echolot-brief-example\.com-\d{4}-\d{2}-\d{2}\.md"$/) });
  const text = await answered.text();
  for (const said of ["# Brief dla agenta", "`Kraków, Polska`", "Czego nie sprawdziliśmy", "`Rywal`: `https://rywal.example`", "/otwarte"]) expect(text, said).toContain(said);
  expect(text).not.toMatch(/odrzucone|zniknelo/);

  for (const [site, run] of [[id, crypto.randomUUID()], [crypto.randomUUID(), runId], ["x", runId], [id, "x"]]) expect((await brief(site, run)).status).toBe(404);
  await db.update(run).set({ status: "running" }).where(eq(run.id, runId));
  expect((await brief(id, runId)).status).toBe(404);
  at.member = null;
  expect((await brief(id, runId)).status).toBe(401);
});

it("answers at most 30 briefs of one member in 10 minutes", async () => {
  at.member = "eager";
  const statuses = [];
  for (let i = 0; i < 31; i++) statuses.push((await brief(crypto.randomUUID(), crypto.randomUUID())).status);
  expect(statuses.slice(29)).toEqual([404, 429]);
});

it("shows the same report and next task after a cycle, and the same result while the cycle runs", async () => {
  const { id, runId } = await measured();
  const result = async () => new Response(await renderToReadableStream(createElement(NextIntlClientProvider, about() as unknown as Parameters<typeof NextIntlClientProvider>[0], await SiteResult({ id, search: {} })))).text();
  const shown = async () => ({ report: await html(id, runId), result: await result(), next: await nextTask(id) });
  const before = await shown();
  const [first] = await db.select().from(answer).where(eq(answer.runId, runId));
  const [{ id: cycle }] = await db.insert(run).values({ siteId: id, kind: "cycle", status: "running", questionSetId: (await db.select().from(run).where(eq(run.id, runId)))[0].questionSetId }).returning();
  await db.insert(answer).values({ ...first, id: undefined, runId: cycle, text: "Polecam tylko Rywal.", answeredAt: new Date() });
  expect(await shown()).toEqual(before);
  await db.update(run).set({ status: "done" }).where(eq(run.id, cycle));
  const { report, next } = await shown();
  expect({ report, next }).toEqual({ report: before.report, next: before.next });
});

it("[C3] counts each fact once and compares them as the register does, in the brief and the report", async () => {
  const { id, runId } = await measured();
  const [home, offer] = await db.insert(page).values(["/", "/oferta"].map((address) => ({ siteId: id, address, kind: "offer" as const }))).returning();
  const site = { siteId: id, source: "site" as const, confirmedAt: new Date(), quote: "Z cennika." };
  const phone = { ...site, type: "phone" as const, value: "+48 123 000 111" };
  await db.insert(fact).values([
    { ...phone, pageId: home.id },
    { ...phone, pageId: offer.id },
    { ...site, type: "price", subject: "Naprawa", value: "1 500 zł brutto", pageId: home.id },
    { ...site, type: "price", subject: "Naprawa", value: "1500 PLN brutto", pageId: offer.id },
    { ...site, type: "price", subject: "Przegląd", value: "100 zł brutto", pageId: home.id },
    { ...site, type: "price", subject: "Przegląd", value: "150 zł brutto", pageId: offer.id },
  ]);
  const [stated, asked] = (await (await brief(id, runId)).text()).split("## 2.");
  // Written two ways is one price.
  for (const value of ["1 500 zł brutto", "1500 PLN brutto", "+48 123 000 111"]) expect(stated).toContain(value);
  expect(stated).not.toContain("150 zł");
  for (const value of ["100 zł brutto", "150 zł brutto"]) expect(asked).toContain(value);
});

describe("[F8.G] the report of a measurement after point zero", () => {
  /** A site with point zero, and a measurement after it that is the run with the answers. */
  async function cycle(status: RunStatus = "done") {
    const given = await measured({ kind: "cycle", status });
    const [{ id: zeroId }] = await db.insert(run).values({ siteId: given.id, kind: "point_zero", status: "done", createdAt: new Date("2026-08-03T10:00:00Z") }).returning();
    const [one] = await db.select().from(answer).where(eq(answer.runId, given.runId)).limit(1);
    await db.insert(answer).values({ ...one, id: undefined, runId: zeroId });
    return given;
  }
  const moved = (metric: FigureMoved["metric"], then: number, now: number, side: FigureMoved["side"]): FigureMoved => ({ metric, basis: "searched", then: { hits: then, of: 3 }, now: { hits: now, of: 3 }, noise: 0.06, side });
  const worse = moved("answers_recommended", 3, 1, "worse");
  const none = { ...worse, now: { hits: 0, of: 0 }, side: null };
  const OK: Compared = { state: "ok", pairs: { shared: 1, of: 2 }, gone: [], figures: [worse], levels: { found: worse, mentioned: moved("buying_presence", 1, 1, "same"), recommended: worse, first: none }, questions: [{ key: "q", question: "Kto naprawi ekspres?", topicId: null, figures: [worse] }], cited: [], wrong: [], domains: [{ host: "katalog.example", then: { hits: 0, of: 0 }, now: { hits: 1, of: 3 } }], mentions: [{ name: "Example (Google)", then: null, now: 0 }], models: [] };

  it("holds figures, levels and questions against point zero, and shows sources and mentions then and now", async () => {
    const { id, runId } = await cycle();
    against.compared = OK;
    const page = await html(id, runId);
    expect(page).toMatch(/<h1[^>]*>Report of a measurement</);
    const answers = await section(id, runId, "report-answers");
    expect(answers).toMatch(/The website is a source Worse Worse: it was 3 of 3, now 1 of 3/);
    expect(answers).toMatch(/The firm is mentioned No change, within the noise/);
    // A side without an answer is no zero.
    expect(answers).toContain(`The firm comes first ${en.audit.noData}`);
    expect(answers).toContain("1 of 2 pairs");
    expect(answers.match(/Worse: it was 3 of 3, now 1 of 3/g)!.length).toBeGreaterThanOrEqual(4);
    const text = plain(page);
    expect(text).toMatch(new RegExp(`katalog.example ${en.audit.noData} 1 of 3`));
    // Not read at point zero, and nothing found now.
    expect(text).toContain(`Example (Google) ${en.audit.noData} 0`);
    expect(text).toContain(en.report.cycle.gate);
    // The brief for an agent is written from point zero.
    expect(page).not.toContain(`/runs/${runId}/brief`);
  });

  it("says why nothing is compared, and one that failed has no report", async () => {
    const { id, runId } = await cycle();
    against.compared = { state: "reading_differs" };
    expect(await section(id, runId, "report-answers")).toContain(en.compared.not.reading_differs);
    expect(await html(id, runId)).not.toContain("data-side");
    await db.update(run).set({ status: "failed" }).where(eq(run.id, runId));
    await expect(html(id, runId)).rejects.toThrow("not found");
  });

  it("point zero has no column to compare with", async () => {
    const { id, runId } = await measured();
    against.compared = OK;
    const page = await html(id, runId);
    expect(page).not.toContain("data-side");
    expect(page).not.toContain("report-gate");
    expect(page).toContain(`/runs/${runId}/brief`);
  });
});
