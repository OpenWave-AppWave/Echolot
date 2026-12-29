import { and, eq } from "drizzle-orm";
import { createFormatter, createTranslator } from "next-intl";
import { afterAll, beforeEach, expect, it } from "vitest";
import { briefFor } from "@/features/score-report";
import { rivalTasks } from "@/features/score-report/server";
import { factsOf } from "@/features/site-audit/server";
import { contradictions, openDisagreements, registerOf } from "@/features/sites/server";
import { db } from "@/platform/db/client";
import { lastComparison, rivalChanges } from "@/platform/db/rivals";
import { fact, firm, followedPhrase, modelCall, page, phrase, positionReading, providerCall, rawResponse, run, type RunKind, runScore, runStep, site, siteProbe, task, topic, topicAnswer } from "@/platform/db/schema";
import { packedAnswer } from "@/platform/net/visit-website";
import { executeRun } from "@/platform/runs/execute-run";
import { newMember, newSite } from "@/test/sites";
import en from "../../messages/en.json";
import { RUNS } from "./runs";

beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const dayAgo = (days: number) => ago(days).toISOString().slice(0, 10);
/** Words that only a competitor wrote. */
const [SENTENCE, SLUG, TITLE] = ["Zanurz grzałkę w zaczarowanym occie", "sekretny-sposob-rywala", "Odkamienianie ekspresu sposobem Rywala"];
const words = "Zdanie, które ma dość słów, żeby strona była przeczytana i nikt nie wziął jej za pustą. ".repeat(4);
const html = (title: string, body = "") => `<html lang="pl"><head><title>${title}</title></head><body><main><h1>${title}</h1><p>${words}</p>${body}</main></body></html>`;
const OFFER = "Naprawa ekspresu do kawy";

type Read = { /** Their pages by path. */ pages?: Record<string, string>; sitemap?: string[]; reviews?: [ours: number, theirs: number]; posts?: { at: string; text: string; url: null }[]; news?: { at: string; host: string; url: string; title: string; text: null }[] };
async function website() {
  const by = await newMember();
  const { id: siteId } = await newSite("example.com", { brand: "Serwis Kowalski", city: "Kraków", services: [OFFER], confirmedAt: ago(70), confirmedBy: by, createdAt: ago(70) });
  const [recognition] = await db.insert(run).values({ siteId, kind: "recognition", status: "done", createdAt: ago(69) }).returning();
  await db.insert(runStep).values({ runId: recognition.id, key: "build_register", position: 1, status: "done" });
  const [offer] = await db.insert(page).values({ siteId, address: "/oferta", kind: "offer", studied: true }).returning();
  const topics = await db.insert(topic).values(["Jak odkamienić ekspres do kawy?", "Ile kosztuje naprawa ekspresu?"].map((question) => ({ siteId, question, key: question, subject: "other" as const, source: "phrase" as const, sourceText: question, scope: "service" as const, createdAt: ago(65) }))).returning();
  const [scale, price] = ["Jak odkamienić", "Ile kosztuje"].map((start) => topics.find(({ question }) => question.startsWith(start))!.id);
  await db.insert(phrase).values([["odkamienianie ekspresu", scale], ["naprawa ekspresu", price]].map(([text, topicId]) => ({ siteId, text, country: "PL", language: "pl", origin: "idea" as const, topicId })));
  const firms = await db.insert(firm).values(["Rywal Kawa", "Ekspres Plus"].map((name, i) => ({ siteId, name, host: `${["rywal", "drugi"][i]}.example`, listingId: `${i + 1}`, reason: "seen", since: ago(66 - i) }))).returning();
  return { by, siteId, offerId: offer.id, topics: { scale, price }, firms: firms.map(({ id }) => id) };
}
type Website = Awaited<ReturnType<typeof website>>;

/** A measurement as the steps before the comparison leave it. */
async function measured({ siteId, offerId, topics, firms }: Website, days: number, kind: RunKind, { pages = {}, sitemap = [], reviews: [ours, theirs] = [20, 20], posts, news }: Read = {}, answers: { scale?: "yes" | "no"; ourPage?: string } = {}) {
  const at = ago(days);
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind, createdAt: at, ...(kind === "point_zero" && { status: "done", finishedAt: new Date(at.getTime() + 3_600_000) }) }).returning();
  const visited = async (row: Partial<typeof siteProbe.$inferInsert> & Pick<typeof siteProbe.$inferInsert, "kind" | "address">, text: string) => {
    const answer = { asked: row.address, address: new URL(row.address, "https://example.com").href, hops: [], status: 200, headers: {}, text, at };
    const [raw] = await db.insert(rawResponse).values({ siteId, ...(await packedAnswer(answer)) }).returning({ id: rawResponse.id });
    await db.insert(siteProbe).values({ siteId, runId, statusCode: 200, at, facts: { ...factsOf({ answer }, new URL(answer.address).host) }, rawResponseId: raw.id, ...row });
  };
  await visited({ kind: "page", address: "/oferta", pageId: offerId }, answers.ourPage ?? html(OFFER));
  await db.insert(topicAnswer).values([
    { runId, topicId: topics.scale, state: answers.scale ?? "no", model: "example/reader", promptVersion: 1, ...(answers.scale === "yes" ? { pageId: offerId, quote: "Tak." } : { missing: "no_fact" }) },
    { runId, topicId: topics.price, state: "partly" as const, pageId: offerId, quote: "Naprawiamy.", missing: "no_fact", model: "example/reader", promptVersion: 1 },
  ]);
  const listing = (id: string, reviews: number, host: string) => ({ id, title: "Firma", host, phone: null, street: "Prosta 1", city: "Kraków", category: null, categoryId: null, more: [], at: null, rating: 4.5, reviews, hasDescription: true, hasHours: true, isClaimed: true });
  const first = Object.entries({ "/": html("Rywal Kawa"), ...pages });
  await db.insert(siteProbe).values([
    // The questions count only once the pages were read.
    { kind: "content" as const, address: "/oferta", facts: {} },
    { kind: "listing" as const, address: "own", facts: { state: "found", isWhole: true, listings: [listing("99", ours, "example.com")] } },
    { kind: "links" as const, address: "places", facts: { state: "found", isWhole: true, places: [] } },
    ...firms.map((firmId, i) => ({ kind: "firm" as const, firmId, address: `listing ${["rywal", "drugi"][i]}.example`, facts: { state: "found", listing: listing(`${i + 1}`, theirs, "x.example") } })),
    { kind: "firm_file" as const, firmId: firms[0], address: "robots rywal.example", facts: { state: "none" } },
    { kind: "firm_file" as const, firmId: firms[0], address: "sitemap rywal.example", facts: { total: sitemap.length + 1, partly: false, isCut: false, first: ["/", ...sitemap].map((path) => `https://rywal.example${path}`) } },
    ...(posts ? [{ kind: "firm" as const, firmId: firms[0], address: "posts rywal.example", facts: { state: "found", isWhole: true, posts } }] : []),
    ...(news ? firms.map((firmId, i) => ({ kind: "firm" as const, firmId, address: `news ${["rywal", "drugi"][i]}.example`, facts: { state: "found", isWhole: true, articles: news } })) : []),
  ].map((row) => ({ siteId, runId, at, ...row })));
  for (const [path, text] of first) await visited({ kind: "firm_page", address: `https://rywal.example${path}`, firmId: firms[0] }, text);
  return runId;
}
const STEPS = RUNS.cycle!.filter(({ key }) => key === "rival_changes" || key === "score_run");
async function finish(runId: string) {
  await executeRun(runId, { cycle: STEPS, point_zero: STEPS }, new AbortController().signal, { tries: 1, firstPauseMs: 1 });
  const steps = await db.select({ key: runStep.key, status: runStep.status, code: runStep.errorCode }).from(runStep).where(eq(runStep.runId, runId)).orderBy(runStep.position);
  return steps.map(({ key, status, code }) => `${key} ${code ?? status}`);
}
const tasksOf = async (siteId: string) => (await db.select().from(task).where(eq(task.siteId, siteId)).orderBy(task.matter, task.place)).filter(({ matter }) => matter === "answer_question" || matter === "reviews");
const codesIn = (tasks: Awaited<ReturnType<typeof tasksOf>>) => Object.fromEntries(tasks.filter(({ goneAt }) => !goneAt).map(({ matter, topicId, reasons }) => [topicId ?? matter, reasons.map(({ code }) => code)]));

const NEW: Read = {
  sitemap: ["/oferta", `/blog/${SLUG}`],
  pages: { "/oferta": html(OFFER, `<p>Naprawa kosztuje 43177 zł. Czas realizacji: 3 dni.</p>`), [`/blog/${SLUG}`]: html(TITLE, `<p>${SENTENCE}.</p>`) },
  reviews: [21, 32],
  posts: [{ at: ago(10).toISOString(), text: SENTENCE, url: null }, { at: ago(50).toISOString(), text: "Stary wpis", url: null }],
  news: [{ at: ago(8).toISOString(), host: "portal.example", url: "https://portal.example/ranking", title: "Rywal Kawa i Ekspres Plus w rankingu", text: null }],
};
const OLD: Read = { sitemap: ["/oferta"], pages: { "/oferta": html(OFFER) } };

it("[D.4] [J.5] [J.6] a comparison says of every change where it went, adds reasons to the tasks that are there, and nothing of a competitor stands in them", async () => {
  const at = await website();
  const { siteId, topics, firms } = at;
  const zero = await measured(at, 60, "point_zero", OLD);
  const old = await measured(at, 30, "cycle", OLD);
  expect(await finish(old)).toEqual(["rival_changes done", "score_run done"]);
  const before = await tasksOf(siteId);
  expect(codesIn(before)).toEqual({ [topics.scale]: ["question_unanswered"], [topics.price]: ["question_unanswered"] });
  expect(await rivalChanges(siteId, ago(90), new Date())).toEqual([]);
  await db.update(siteProbe).set({ at: ago(30) }).where(eq(siteProbe.runId, old));

  const calls = await db.$count(providerCall) + await db.$count(modelCall);
  const now = await measured(at, 0, "cycle", NEW);
  expect(await finish(now)).toEqual(["rival_changes done", "score_run done"]);
  const changes = await rivalChanges(siteId, ago(90), new Date());
  const taskOf = await rivalTasks(siteId);
  const tasks = await tasksOf(siteId);
  const idOf = (topicId: string | null) => tasks.find((one) => one.topicId === topicId)!.id;
  expect(changes.map((one) => [one.firms.join(), one.kind, one.before, one.after, one.consequence, taskOf(one)?.id ?? null]).sort()).toEqual(([
    ["Ekspres Plus", "reviews", 20, 32, "inform", null],
    ["Rywal Kawa", "new_page", null, TITLE, "topic", idOf(topics.scale)],
    ["Rywal Kawa", "post", null, SENTENCE, "inform", null],
    ["Rywal Kawa", "price", null, "43177 pln", "our_page", idOf(topics.price)],
    ["Rywal Kawa", "reviews", 20, 32, "inform", null],
    ["Rywal Kawa", "term", null, "3 dni", "our_page", idOf(topics.price)],
    ["Rywal Kawa,Ekspres Plus", "article", null, "Rywal Kawa i Ekspres Plus w rankingu", "inform", null],
    ["Rywal Kawa,Ekspres Plus", "reviews", 1, 12, "listing", idOf(null)],
  ] as unknown[][]).sort());
  expect((await lastComparison(siteId))!.facts).toMatchObject({ reviews: "faster", reviewsOf: 2, have: { [topics.price]: { price: false, term: false }, [topics.scale]: { price: null, term: null } } });
  expect(codesIn(tasks)).toEqual({ [topics.scale]: ["question_unanswered", "rival_text"], [topics.price]: ["question_unanswered", "rival_price", "rival_term"], reviews: ["rivals_reviews_faster"] });
  // The tasks that were there took the reasons: none was made beside them.
  expect(tasks.filter(({ topicId }) => topicId).map(({ id }) => id).sort()).toEqual(before.map(({ id }) => id).sort());
  expect(tasks.flatMap(({ reasons }) => reasons).filter(({ code }) => code === "rival_text")).toMatchObject([{ tool: "rival_changes", details: { topicIds: [topics.scale], firmIds: [firms[0]] } }]);

  // The brief needs a point zero that was scored.
  await db.update(runScore).set({ runId: zero }).where(eq(runScore.runId, old));
  const words = { t: createTranslator({ locale: "en", messages: en }), format: createFormatter({ locale: "en", timeZone: "UTC" }), locale: "en" } as unknown as Parameters<typeof briefFor>[3];
  const brief = await briefFor(siteId, zero, { registerOf, contradictions, openDisagreements }, words);
  // The brief holds the reasons, and every place where words are kept or sent from holds none of theirs.
  expect(brief!.markdown).toContain(en.score.code.rival_price);
  // An id may hold any digits by chance.
  const written = JSON.stringify([tasks, await db.select().from(fact), await db.select().from(topic), brief]).replace(/[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}/g, "");
  for (const theirs of [SENTENCE, SLUG, TITLE, "43177", "rywal.example"]) expect(written.includes(theirs), theirs).toBe(false);
  // Nobody was asked anything for it, so nothing of theirs was sent.
  expect(await db.$count(providerCall) + await db.$count(modelCall)).toBe(calls);
});

it("[J.5] a reason leaves when our page says it or the question is answered, a dismissed task stays closed, and a restart writes once", async () => {
  const at = await website();
  const { siteId, topics } = at;
  await measured(at, 60, "point_zero", OLD);
  const first = await measured(at, 30, "cycle", NEW);
  await finish(first);
  const known = await db.$count(siteProbe, eq(siteProbe.runId, first));
  await db.update(run).set({ status: "running" }).where(eq(run.id, first));
  await db.update(runStep).set({ status: "running" }).where(and(eq(runStep.runId, first), eq(runStep.key, "rival_changes")));
  await finish(first);
  expect(await db.$count(siteProbe, eq(siteProbe.runId, first))).toBe(known);
  await db.update(siteProbe).set({ at: ago(30) }).where(eq(siteProbe.runId, first));
  await db.update(task).set({ state: "dismissed" }).where(and(eq(task.siteId, siteId), eq(task.matter, "reviews")));

  // A cycle two weeks later compares nothing, and what was said still stands.
  const between = await measured(at, 16, "cycle", NEW);
  expect(await finish(between)).toEqual(["rival_changes comparison_not_due", "score_run done"]);
  expect(codesIn(await tasksOf(siteId))).toMatchObject({ [topics.scale]: ["question_unanswered", "rival_text"], [topics.price]: ["question_unanswered", "rival_price", "rival_term"] });

  const last = await measured(at, 0, "cycle", { ...NEW, reviews: [22, 45] }, { scale: "yes", ourPage: html(OFFER, "<p>Naprawa od 200 zł.</p>") });
  expect(await finish(last)).toEqual(["rival_changes done", "score_run done"]);
  const tasks = await tasksOf(siteId);
  expect(codesIn(tasks)).toMatchObject({ [topics.price]: ["question_unanswered", "rival_term"] });
  expect(tasks.find(({ topicId }) => topicId === topics.scale)?.goneAt).not.toBeNull();
  expect(tasks.find(({ matter }) => matter === "reviews")).toMatchObject({ state: "dismissed", goneAt: null });
});

it("[J.3] ads on our phrases are told from the readings, and a firm that joined later has no change until its second reading", async () => {
  const at = await website();
  const { siteId, by, firms } = at;
  await measured(at, 60, "point_zero", OLD);
  await db.delete(siteProbe).where(eq(siteProbe.firmId, firms[1]));
  const [{ id: phraseId }] = await db.select().from(phrase).where(eq(phrase.text, "naprawa ekspresu"));
  const [{ id: followedId }] = await db.insert(followedPhrase).values({ phraseId, siteId, purpose: "offer", locationCode: 2616, core: true, onMaps: false, addedBy: by, addedAt: ago(70) }).returning();
  await db.insert(positionReading).values([70, 66, 63, 21, 18].map((days) => ({ followedId, siteId, surface: "google" as const, day: dayAgo(days), top: { organic: {}, paid: days < 60 ? ["rywal.example"] : [] } })));
  expect(await finish(await measured(at, 0, "cycle", { ...OLD, reviews: [20, 28] }))).toEqual(["rival_changes done", "score_run done"]);
  expect((await rivalChanges(siteId, ago(1), new Date())).map(({ firms: of, kind, before, after, consequence }) => [of.join(), kind, before, after, consequence]).sort()).toEqual([
    ["Rywal Kawa", "ads_on_phrases", 0, 1, "inform"], ["Rywal Kawa", "reviews", 0, 8, "listing"], ["Rywal Kawa", "reviews", 20, 28, "inform"],
  ]);
  expect((await lastComparison(siteId))!.facts.reviewsOf).toBe(1);
});

it("[J.3] a trial and point zero compare nothing, and neither does a site without competitors", async () => {
  const at = await website();
  expect(await finish(await measured(at, 60, "point_zero", OLD))).toEqual([]);
  await db.update(firm).set({ until: new Date() });
  expect(await finish(await measured(at, 0, "cycle", OLD))).toEqual(["rival_changes no_competitors", "score_run done"]);
});
