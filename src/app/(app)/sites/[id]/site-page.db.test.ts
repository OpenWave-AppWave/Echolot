import { eq } from "drizzle-orm";
import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../../messages/en.json";
import { Analysis } from "@/features/answers";
import { Questions } from "@/features/questions";
import { QuestionMap, SiteResult } from "@/features/score-report";
import { db } from "@/platform/db/client";
import { answer, answerReading, answerSource, page, phrase, question, questionSet, run, runScore, site, siteChange, siteProbe, task, topicAnswer } from "@/platform/db/schema";
import { asked, newMember, newSite } from "@/test/sites";
import { SitePage } from "./site-page";

const about = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
vi.mock("next-intl/server", () => ({ getTranslations: async () => createTranslator(about), getFormatter: async () => createFormatter(about), getLocale: async () => "en" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams(), notFound: () => { throw new Error("not found"); } }));
vi.mock("@/platform/auth/session", () => ({ requireMember: async () => ({ user: { id: "member" } }) }));
// The real one draws into the page of a browser.
vi.mock("@/platform/shell/address-sheet", () => ({ AddressSheet: ({ title, about: says, children }: { title: ReactNode; about: string; children: ReactNode }) => createElement("dialog", null, title, " | ", says, " | ", children) }));
beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

/** The words of a screen, as somebody reads them. */
async function words(screen: ReactNode) {
  const stream = await renderToReadableStream(createElement(NextIntlClientProvider, about as unknown as Parameters<typeof NextIntlClientProvider>[0], screen));
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
}
const sheet = async (id: string, address: string) => words(createElement(SitePage, { id, search: { page: address }, here: `/sites/${id}` }));

/** A site after its point zero: one question it was asked about in three answers, of which one cites its page, and one that was not. */
async function measured() {
  const by = await newMember();
  const { id } = await newSite("example.com", { brand: "Example", city: "Kraków", services: ["Naprawa"], confirmedAt: new Date(), confirmedBy: by });
  const [set] = await db.insert(questionSet).values({ siteId: id, version: 1 }).returning();
  const [one] = await db.insert(question).values({ ...(await asked(id, set.id, 1, "Kto naprawi ekspres?")), basket: "buying" }).returning();
  await db.update(questionSet).set({ approvedAt: new Date(), approvedBy: by }).where(eq(questionSet.id, set.id));
  const [offer] = await db.insert(page).values({ siteId: id, address: "/oferta", kind: "offer", studied: true }).returning();
  const [{ id: runId }] = await db.insert(run).values({ siteId: id, kind: "point_zero", status: "done", questionSetId: set.id }).returning();
  for (const repetition of [1, 2, 3]) {
    const [{ id: answerId }] = await db.insert(answer).values({ siteId: id, runId, questionId: one.id, platform: "chatgpt", origin: "app", repetition, attempt: 1, state: "valid", basis: "searched", text: "Polecam Example z Krakowa.", language: "pl", answeredAt: new Date() }).returning();
    await db.insert(answerSource).values({ answerId, position: 1, url: repetition === 1 ? "https://www.example.com/oferta/?utm_source=chatgpt.com" : "https://rywal.example/", host: repetition === 1 ? "example.com" : "rywal.example", title: null, cited: true });
    await db.insert(answerReading).values({ siteId: id, answerId, runId, model: "example/reader", promptVersion: 1, madeWith: "one", refused: false, treatment: "described", quote: null, recommended: [{ name: "Example", quote: "Example" }] });
  }
  await db.insert(topicAnswer).values({ runId, topicId: one.topicId, state: "partly", pageId: offer.id, quote: "Naprawiamy ekspresy.", missing: "no_fact", model: "example/reader", promptVersion: 1 });
  const stages = [1, 2, 3, 4, 5].map((stage) => ({ stage, points: stage === 2 ? 1 : 3, verdict: "partial", decided: [], missing: [], unread: [] }));
  await db.insert(runScore).values({ siteId: id, runId, version: 1, rulesVersion: 1, score: 83, stages, gate: [], inputs: { businessType: "national_service" } });
  const work = { siteId: id, stage: 3, strength: "medium", impact: 2, effort: "s", owner: "us", area: "content", phase: "F5", isGuess: false, reasons: [] } satisfies Partial<typeof task.$inferInsert>;
  await db.insert(task).values([{ ...work, matter: "title", place: "/oferta", pageId: offer.id }, { ...work, matter: "noindex", place: "/kontakt" }, { ...work, matter: "answer_question", place: "x", topicId: one.topicId }]);
  await db.insert(siteChange).values({ siteId: id, pageId: offer.id, at: new Date(), field: "title", before: "Stara oferta", after: "Nowa oferta", planned: false });
  return { id, by, topicId: one.topicId, pageId: offer.id, runId, questionId: one.id, setId: set.id };
}

it("[D.6] any form of an address opens one sheet with what every feature stored about the page", async () => {
  const { id } = await measured();
  for (const address of ["/oferta", "https://www.example.com/oferta/?utm_source=chatgpt.com"]) {
    const text = await sheet(id, address);
    expect(text).toContain("/oferta | Everything Echolot stored");
    expect(text).toContain("Cited in 1 of 3 answers with a web search");
    expect(text).toContain(en.tasks.matter.title.title);
    expect(text).not.toContain(en.tasks.matter.noindex.title);
    expect(text).toContain("Nowa oferta");
    // What has no source yet says what it needs.
    expect(text).toContain("Google Search Console is needed.");
    expect(text).toContain("The logs of the server are needed.");
  }
});

it("[D.6] a page nobody read says so and shows no flaw, and somebody else's address opens nothing", async () => {
  const { id } = await measured();
  const text = await sheet(id, "/nieznana");
  expect(text).toContain("Cited in 0 of 3 answers");
  // This site has answers and no visit to its pages: nobody can say yet what is studied.
  expect(text).toContain("What was read Not measured yet.");
  expect(text).toContain("This page is not watched for changes.");
  expect(text).not.toContain(en.page.noRemarks);
  for (const other of ["https://rywal.example/", "//rywal.example/oferta", "javascript:alert(1)", "example.com:443/x", ""]) expect((await sheet(id, other)).trim(), other).toBe("");
  // Before any measurement nothing is a zero.
  const { id: fresh } = await newSite("example.pl");
  expect(await sheet(fresh, "/")).not.toMatch(/\b0 of\b/);
});

it("[T.3] a question of the bank outside the set is not measured, and one without demand has no data", async () => {
  const { id, topicId } = await measured();
  const topics = [{ id: topicId, question: "Kto naprawi ekspres?", subject: "other" as const, demand: null }, { id: crypto.randomUUID(), question: "Ile kosztuje przegląd?", subject: "price" as const, demand: null }];
  const map = async (search: Record<string, string>) => words(await QuestionMap({ id, topics, search }));
  expect(await map({})).toMatch(/Kto naprawi ekspres\? other Without the fact no data 0 of 3 answers 3 of 3 answers rywal\.example: 2 of 3 To do/);
  expect(await map({})).toMatch(/Ile kosztuje przegląd\? price Not checked no data not measured not measured not measured none/);
  expect(await map({ subject: "price" })).not.toMatch(/Kto naprawi/);
  expect(await map({ topic: topicId })).toMatch(/Other websites cited How many answers [^.]+\. One answer may name several\. Other websites are counted [^.]+\. rywal\.example 2 of 3 answers/);
});

it("[M.2] [M.3] a figure opens its meaning, unit, what it is counted from, its date and the rows behind it", async () => {
  const { id } = await measured();
  const score = await words(await SiteResult({ id, search: { figure: "site_score" } }));
  for (const said of [en.metrics.site_score.what, "Value 83 of 100", "Unit points", "Counted from five stages", "Measured", en.score.comparedLater, "8.3 of 25", "20 of 20"]) expect(score, said).toContain(said);
  const cited = await words(await Analysis({ id, view: "recommended", search: { figure: "own_cited" }, nextStep: null, corrected: async () => ({ ok: true }) as never }));
  const dialog = cited.slice(cited.indexOf(" | "));
  for (const said of [en.metrics.own_cited.what, "1 of 3", "Unit a share: how many of how many", "answers: 3", en.analysis.noReference]) expect(dialog, said).toContain(said);
  expect(dialog.match(/P01 Kto naprawi ekspres\?/g)).toHaveLength(3);
});

it("[O.4] a first place from three answers is no headline: the raw counts stand with the reason", async () => {
  const { id } = await measured();
  const text = await words(await Analysis({ id, view: "recommended", search: {}, nextStep: null, corrected: async () => ({ ok: true }) as never }));
  expect(text).toContain("Too few answers to give a place. It takes 30 answers, 3 that cite the website and 2 assistants. So far first in 3 of 3 answers. Answers that cite the website: 1. Assistants: 1.");
});

it("[U.11] a field of squares opens whom each of its answers recommends, with its words and the way to the stored answer", async () => {
  const { id, questionId } = await measured();
  const text = await words(await Analysis({ id, view: "recommended", search: { question: questionId, platform: "chatgpt" }, nextStep: null, corrected: async () => ({ ok: true }) as never }));
  const dialog = text.slice(text.indexOf(" | "));
  for (const said of ["ChatGPT | recommends: 3 of 3", "answer 1, recommends: Example Polecam Example z Krakowa. Speaks of your firm", "answer 3, recommends: Example"]) expect(dialog, said).toContain(said);
  expect(dialog.match(/The whole answer and its sources/g)).toHaveLength(3);
});

const analysis = async (id: string, figure?: string) => words(await Analysis({ id, view: figure === "domain_answers" ? "cited" : "recommended", search: { figure }, nextStep: null, corrected: async () => ({ ok: true }) as never }));
const opened = (text: string) => text.slice(text.indexOf(" | "));

it("[D.6] a page that was not measured yet, could not be read, and is not studied are three things", async () => {
  const { id, pageId, runId } = await measured();
  expect(await sheet(id, "/oferta")).toContain("Remarks Not measured yet.");
  const probe = { siteId: id, runId, kind: "page", at: new Date() } as const;
  const [home] = await db.insert(page).values({ siteId: id, address: "/", kind: "home", studied: true }).returning();
  await db.insert(siteProbe).values([{ ...probe, pageId, address: "/oferta", problem: "website_timeout" }, { ...probe, pageId: home.id, address: "/", problem: "website_timeout" }]);
  const failed = await sheet(id, "/oferta");
  expect(failed).toMatch(/Remarks As of [^.]+\. This page could not be read in this measurement\./);
  expect(await sheet(id, "/")).toMatch(/Changes on the website This page could not be read/);
  expect(await sheet(id, "/nieznana")).toContain("is not among those that are read in full");
  for (const text of [failed, await sheet(id, "/nieznana")]) expect(text).not.toContain(en.page.noRemarks);
});

it("[D.6] no change is reported only when the page was read before", async () => {
  const { id, runId } = await measured();
  const [home] = await db.insert(page).values({ siteId: id, address: "/", kind: "home", studied: true }).returning();
  const look = { siteId: id, pageId: home.id, kind: "page", address: "/", statusCode: 200, facts: { page: { title: "Example" } } } as const;
  // A look between two measurements reads the page without being one.
  const [first, second] = await db.insert(run).values([{ siteId: id, kind: "drift", status: "done" }, { siteId: id, kind: "drift", status: "done" }]).returning();
  await db.insert(siteProbe).values({ ...look, runId: first.id, at: new Date("2026-12-01T11:30:00Z") });
  expect(await sheet(id, "/")).toMatch(/As of December 1, 2026\. Read once so far/);
  await db.insert(siteProbe).values({ ...look, runId: second.id, at: new Date("2026-12-02T11:30:00Z") });
  expect(await sheet(id, "/")).toMatch(/As of December 2, 2026\. No change of the title/);
  expect(runId).toBeTruthy();
});

it("[D.6] [M.2] a page counts a link in the text like the figure of the website, and only from a measurement that ended", async () => {
  const { id, runId, questionId, setId } = await measured();
  const given = { siteId: id, questionId, platform: "gemini", origin: "app", repetition: 1, attempt: 1, state: "valid", basis: "searched", language: "pl", answeredAt: new Date() } as const;
  const text = "Polecam Example z Krakowa: https://example.com/oferta.";
  const [linked] = await db.insert(answer).values({ ...given, runId, text }).returning();
  await db.insert(answerReading).values({ siteId: id, answerId: linked.id, runId, model: "example/reader", promptVersion: 1, madeWith: "one", refused: false, treatment: "described", quote: null, recommended: [] });
  expect(await sheet(id, "/oferta")).toContain("Cited in 2 of 4 answers with a web search.");
  expect(opened(await analysis(id, "own_cited"))).toContain("2 of 4");
  // One that still runs has asked a part of its questions.
  const [running] = await db.insert(run).values({ siteId: id, kind: "trial", status: "running", questionSetId: setId, createdAt: new Date(Date.now() + 60_000) }).returning();
  await db.insert(answer).values({ ...given, runId: running.id, text });
  expect(await sheet(id, "/oferta")).toContain("Cited in 2 of 4 answers with a web search.");
});

it("[M.1] [M.3] every count of the sheet says what it means and from when it is", async () => {
  const { id, topicId } = await measured();
  const text = await sheet(id, "/oferta");
  for (const metric of ["page_cited", "page_in_google"] as const) expect(text, metric).toContain(en.metrics[metric].what);
  expect(text).toMatch(/Tasks As of \w+ \d+, \d{4}\./);
  const topics = [{ id: topicId, question: "Kto naprawi ekspres?", subject: "other" as const, demand: null }];
  const map = async (search: Record<string, string>) => opened(await words(await QuestionMap({ id, topics, search })));
  for (const metric of ["question_ours", "others_cited", "answers_vacant"] as const) expect(await map({ topic: topicId }), metric).toContain(en.metrics[metric].what);
  expect(await map({ figure: "questions_answered" })).toMatch(/Value 0 of 1 .*Kto naprawi ekspres\? Without the fact/);
  expect(await map({ figure: "answers_vacant" })).toMatch(/questions put to the assistants: 1 of 1 .*Kto naprawi ekspres\? 0 of 3 answers/);
  expect(await map({ figure: "question_ours" })).toMatch(/Kto naprawi ekspres\? 3 of 3 answers/);
  expect(await map({ figure: "others_cited" })).toMatch(/Kto naprawi ekspres\? rywal\.example: 2 of 3/);
});

it("[M.3] [U.4] without a competitor there is no share, and its address opens nothing", async () => {
  const { id } = await measured();
  const text = await analysis(id, "share_of_voice");
  expect(text).not.toContain(en.metrics.share_of_voice.name);
  expect(text).not.toMatch(/Counted from no data|recommendations of your firm/);
});

it("[M.2] the list of sources leaves none out, and opens the answers behind it", async () => {
  const { id, runId } = await measured();
  const [{ id: answerId }] = await db.select({ id: answer.id }).from(answer).where(eq(answer.runId, runId)).limit(1);
  await db.insert(answerSource).values(Array.from({ length: 13 }, (_, i) => ({ answerId, position: i + 2, url: `https://katalog${i}.example/`, host: `katalog${i}.example`, title: null, cited: true })));
  const text = await analysis(id, "domain_answers");
  // 13 directories and the rival; the website itself stands in the sentence above them.
  expect(text).toMatch(/Assistants cite your website in 1 of 3 buying answers\..* All 14 /);
  for (let i = 0; i < 13; i++) expect(text.slice(0, text.indexOf(" | "))).toContain(`katalog${i}.example`);
  expect(opened(text)).toMatch(/Counted from answers: 3 .*katalog12\.example/);
  expect(opened(text)).toContain("example.com");
});

it("[M.2] [F2.7] demand and the price of a click open their phrases, months and date", async () => {
  const { id } = await measured();
  const months = Array.from({ length: 12 }, (_, i) => ({ year: 2026, month: i + 1, volume: i < 4 ? 5400 : 0 }));
  await db.insert(phrase).values({ siteId: id, text: "naprawa", service: "Naprawa", country: "PL", language: "pl", months, cpc: 1.5, origin: "suggested", readAt: new Date("2026-12-20T11:30:00Z") });
  const screen = async (figure?: string) => words(await Questions({ id, search: { figure }, nextStep: null, map: () => null, startAudit: async () => ({ ok: true }), estimate: null }));
  expect(await screen()).toMatch(/As of Dec 20, 2026\..*Searched only in some months: “naprawa” in 4 of 12 months, with at most 5,400 searches in one/);
  expect(opened(await screen("phrase_demand"))).toMatch(/Measured Dec 20, 2026 .*naprawa Jan 2026: 5,400, .*Dec 2026: 0 0/);
  expect(opened(await screen("phrase_cpc"))).toMatch(/Unit US dollars .*naprawa \$1\.50/);
});
