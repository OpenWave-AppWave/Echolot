import { eq } from "drizzle-orm";
import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../../messages/en.json";
import { Analysis } from "@/features/answers";
import { QuestionMap, SiteResult } from "@/features/score-report";
import { db } from "@/platform/db/client";
import { answer, answerReading, answerSource, page, question, questionSet, run, runScore, site, siteChange, task, topicAnswer } from "@/platform/db/schema";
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

/** A site after its trial: one question it was asked about in three answers, of which one cites its page, and one that was not. */
async function measured() {
  const by = await newMember();
  const { id } = await newSite("example.com", { brand: "Example", city: "Kraków", services: ["Naprawa"], confirmedAt: new Date(), confirmedBy: by });
  const [set] = await db.insert(questionSet).values({ siteId: id, version: 1 }).returning();
  const [one] = await db.insert(question).values({ ...(await asked(id, set.id, 1, "Kto naprawi ekspres?")), basket: "buying" }).returning();
  await db.update(questionSet).set({ approvedAt: new Date(), approvedBy: by }).where(eq(questionSet.id, set.id));
  const [offer] = await db.insert(page).values({ siteId: id, address: "/oferta", kind: "offer", studied: true }).returning();
  const [{ id: runId }] = await db.insert(run).values({ siteId: id, kind: "trial", status: "done", questionSetId: set.id }).returning();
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
  return { id, topicId: one.topicId };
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
  expect(text).toContain("This page is not among those that are read in full.");
  expect(text).toContain("This page is not watched for changes.");
  expect(text).not.toContain(en.page.noRemarks);
  for (const other of ["https://rywal.example/", "//rywal.example/oferta", "javascript:alert(1)", ""]) expect((await sheet(id, other)).trim(), other).toBe("");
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
  expect(await map({ topic: topicId })).toMatch(/Other websites cited rywal\.example 2 of 3 answers/);
});

it("[M.2] [M.3] a figure opens its meaning, unit, what it is counted from, its date and the rows behind it", async () => {
  const { id } = await measured();
  const score = await words(await SiteResult({ id, search: { figure: "site_score" } }));
  for (const said of [en.metrics.site_score.what, "Value 83 of 100", "Unit points", "Counted from five stages", "Measured", en.score.comparedLater, "8.3 of 25", "20 of 20"]) expect(score, said).toContain(said);
  const cited = await words(await Analysis({ id, search: { figure: "own_cited" }, nextStep: null, corrected: async () => ({ ok: true }) as never }));
  const dialog = cited.slice(cited.indexOf(" | "));
  for (const said of [en.metrics.own_cited.what, "1 of 3", "Unit a share: how many of how many", "answers: 3", en.analysis.noReference]) expect(dialog, said).toContain(said);
  expect(dialog.match(/P01 Kto naprawi ekspres\?/g)).toHaveLength(3);
});

it("[O.4] a first place from three answers is no headline: the raw counts stand with the reason", async () => {
  const { id } = await measured();
  const text = await words(await Analysis({ id, search: {}, nextStep: null, corrected: async () => ({ ok: true }) as never }));
  expect(text).toContain("Too few answers to give a place. It takes 30 answers, 3 that cite the website and 2 assistants. So far first in 3 of 3 answers. Answers that cite the website: 1. Assistants: 1.");
});
