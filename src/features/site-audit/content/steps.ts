import { robotsState } from "@/lib/robots";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, ne, or } from "drizzle-orm";
import { EMPTY_WORDS } from "@/lib/html";
import { isOwn, pageOf } from "@/lib/own-address";
import { siteAddress } from "@/lib/site-address";
import { wordCount } from "@/lib/text";
import { db } from "@/platform/db/client";
import { answer, answerSource, fact, page, pageCard, run, siteProbe, topic, topicAnswer } from "@/platform/db/schema";
import { WORKING_SCOPES } from "@/platform/db/question-kinds";
import { visit } from "@/platform/net/visit-website";
import { ask, current } from "@/platform/providers/openrouter";
import { readRaw } from "@/platform/providers/raw-answer";
import { itemsOf, joinedUnits } from "@/platform/runs/joined-units";
import { type StepContext, type StepDefinition, StepError } from "@/platform/runs/steps";
import { keep, MB, probes, split } from "../outside/kept";
import { usOf } from "../outside/us";
import { allowedBy, keepVisit } from "../outside/visits";
import { factsOf, type ProbeFacts } from "../probe";
import { checkedCard, type CheckedCard, stillHold } from "./card";
import { type AnswersHeld, documentsOf, type FilesHeld, whereSaid, type WrongStatements } from "./held";
import { type About, type PageReading, readingOf, textOf } from "./page-reading";
import { amountsSaid, notOnPage, pagePrices } from "./prices";
import { shared, stateOf } from "./topics";
import { CARD_VERSION, cardQuestion, TOPICS_VERSION, topicsQuestion } from "./prompt";
import { contentOf } from "./walk";

/** What other features know and this one needs. */
export type Joined = { wrongStatements: (siteId: string, runId: string, /** Without what was read later. */ isAlone?: boolean) => Promise<WrongStatements>; openDisagreements: (siteId: string) => Promise<number | null> };
const FIRMS = 3;

type Probe = typeof siteProbe.$inferSelect;
export const pageFactsIn = (row: Probe) => (row.facts as Partial<ProbeFacts>).page ?? null;
/** The HTML a visit brought, or nothing when it is no longer kept. */
export const htmlOf = async ({ rawResponseId }: Pick<Probe, "rawResponseId">) => ((await readRaw(rawResponseId, 40 * MB)) as { text?: string } | null)?.text ?? null;

/** The studied pages of this run that opened, the home page first. */
export async function openedPages(runId: string) {
  const [rows, kinds] = await Promise.all([
    probes(runId, "page"),
    db.select({ id: page.id, kind: page.kind }).from(page).innerJoin(siteProbe, eq(siteProbe.pageId, page.id)).where(eq(siteProbe.runId, runId)),
  ]);
  const kindOf = new Map(kinds.map(({ id, kind }) => [id, kind]));
  return rows.filter((row) => row.agent === "browser" && row.pageId && row.statusCode === 200 && pageFactsIn(row)).map((row) => ({ ...row, pageKind: kindOf.get(row.pageId!) ?? "other" }))// Visits end in any order; what is read and shown must not depend on it.
    .sort((a, b) => Number(b.pageKind === "home") - Number(a.pageKind === "home") || a.address.localeCompare(b.address));
}

/** Our firm and its facts, against which its pages are read. */
export async function aboutUs(siteId: string): Promise<About & { brand: string }> {
  const [us, facts] = await Promise.all([usOf(siteId), db.select().from(fact).where(and(eq(fact.siteId, siteId), isNull(fact.until))).orderBy(asc(fact.since), asc(fact.id))]);
  return { brand: us.brand, language: us.language, services: us.site.services, city: us.city, phones: us.phones, register: facts.map(({ id, type, subject, value, modelCallId, confirmedAt }) => ({ id, type, subject, value, isKnown: type !== "number" || !!modelCallId || !!confirmedAt })) };
}

/** Every address a valid answer of the run leads to: its cited sources, and the links written in its words. */
async function citedIn(runId: string) {
  const valid = and(eq(answer.runId, runId), eq(answer.state, "valid"));
  const [sources, texts] = await Promise.all([
    db.select({ url: answerSource.url, answerId: answerSource.answerId }).from(answerSource).innerJoin(answer, eq(answer.id, answerSource.answerId)).where(and(valid, eq(answerSource.cited, true))),
    db.select({ answerId: answer.id, text: answer.text }).from(answer).where(valid),
  ]);
  const written = texts.flatMap(({ answerId, text }) => (text?.match(/https?:\/\/[^\s)>\]"]{1,2000}/g) ?? []).map((url) => url.replace(/[.,;:!?*_]{1,20}$/, "")).filter((url) => URL.canParse(url)).map((url) => ({ url: new URL(url).href, answerId })));
  return [...sources, ...written].sort((a, b) => a.url.localeCompare(b.url));
}

/** The page of each competitor that the answers of this run lead to most often. */
export async function citedPages(siteId: string, runId: string) {
  const [{ rivals }, rows] = await Promise.all([usOf(siteId), citedIn(runId)]);
  return rivals
    .flatMap(({ id, host }) => {
      if (!host) return [];
      const pages = Map.groupBy(rows.filter(({ url }) => isOwn(url, [{ host, basePath: "" }])), ({ url }) => pageOf(url));
      const [best] = [...pages.values()].map((all) => ({ url: all[0].url, answers: new Set(all.map(({ answerId }) => answerId)).size })).sort((a, b) => b.answers - a.answers);
      return best ? [{ firmId: id, host, ...best }] : [];
    })
    .sort((a, b) => b.answers - a.answers)
    .slice(0, FIRMS);
}

/** The files for machines and the documents, held against the pages of a run. `isGone`: an answer they rest on is no longer kept. */
export async function filesHeld(runId: string, pages: Awaited<ReturnType<typeof openedPages>>): Promise<{ held: FilesHeld; isGone: boolean }> {
  let isGone = false;
  const textIn = async (row: Probe) => {
    const text = await htmlOf(row);
    if (text === null) isGone = true;
    return text;
  };
  const [own, markdown, files, read] = await Promise.all([Promise.all(pages.map(async (row) => {
    const html = await textIn(row);
    const { blocks } = contentOf(html ?? "");
    const text = textOf(blocks);
    return { address: row.address, prices: pagePrices(blocks), said: amountsSaid(text), isRead: html !== null && wordCount(text) >= EMPTY_WORDS };
  })), probes(runId, "markdown", "accept"), probes(runId, "file"), readPages(runId)]);
  const isText = (row: Probe) => row.statusCode === 200 && !/html/i.test((row.facts as Partial<ProbeFacts>).headers?.["content-type"] ?? "html");
  const held: FilesHeld = { files: [], documents: documentsOf(read.filter(({ kind }) => kind === "content").map((row) => ({ address: row.address, reading: readingIn(row)! }))) };
  held.partly = own.some(({ isRead }) => !isRead);
  for (const row of [...markdown, ...files.filter(({ address }) => address !== "/robots.txt")].filter(isText)) {
    const text = await textIn(row);
    if (!text) continue;
    const its = own.find(({ address }) => address === row.address);
    // A page that showed no text has no prices to be held against, and a file about all pages needs all of them.
    if (its ? !its.isRead : held.partly) continue;
    const against = its ? [its] : own;
    const missing = notOnPage(text, against.flatMap(({ prices }) => prices), new Set(against.flatMap(({ said }) => [...said])));
    // A line of a file about the whole website may speak of a page that was not studied.
    held.files.push({ address: (row.facts as Partial<ProbeFacts>).asked ?? row.address, rawId: row.rawResponseId, isOfPage: !!its, missing: missing.slice(0, 20), count: missing.length, says: its ? [...new Set(its.prices.flatMap(({ amounts, currency }) => amounts.map((one) => `${one} ${currency ?? ""}`.trim())))].slice(0, 5) : [] });
  }
  return { held, isGone };
}

const readContent = (needs: string[], { wrongStatements, openDisagreements }: Joined): StepDefinition => ({
  key: "read_content",
  needs: [...needs, "probe_site", "visit_cited", "snapshot_firms"],
  apart: true,
  async units({ siteId, runId }) {
    const [pages, firms] = await Promise.all([openedPages(runId), citedPages(siteId, runId)]);
    if (!pages.length) throw new StepError("final", "site_not_read");
    return [...pages.map(({ address }) => `page ${address}`), "files", "answers", ...firms.map(({ host }) => `firm ${host}`)];
  },
  async run(unit, context) {
    const { siteId, runId } = context;
    const [what, rest] = split(unit.includes(" ") ? unit : `${unit} `);
    if (what === "firm") {
      const cited = (await citedPages(siteId, runId)).find(({ host }) => host === rest);
      if (!cited) return;
      const { url, firmId, host, answers } = cited;
      const about = { kind: "firm_content" as const, address: url, firmId };
      const start = `https://${siteAddress(url)!.host}/robots.txt`;
      const robots = await visit(start, context);
      // A website that does not answer, or whose rules cannot be read, is left alone.
      const state = robotsState(robots.answer?.status ?? null, robots.answer?.text ?? "");
      const mayRead = state === "stops" ? () => false : allowedBy(state === "read" ? robots.answer!.text : "", siteAddress(url)!.host);
      if (!mayRead(url)) return async (tx) => void (await tx.insert(siteProbe).values({ siteId, runId, ...about, problem: "robots_refused", facts: { answers }, at: new Date() }));
      const got = await visit(url, context, { mayFollow: mayRead });
      const facts = factsOf(got, siteAddress(url)!.host);
      const { language, services, city } = await aboutUs(siteId);
      // Our register says nothing about a competitor, and nothing of theirs may reach it.
      return keepVisit(context, about, got, { host, answers, ...(facts.page && { reading: readingOf(got.answer!.text, { language, services, city, phones: [], register: [] }, { description: facts.page.description, h1: facts.page.counts.h1 }) }) });
    }
    const pages = await openedPages(runId);
    if (what === "page") {
      const row = pages.find(({ address }) => address === rest)!;
      const [html, about] = await Promise.all([htmlOf(row), aboutUs(siteId)]);
      if (html === null) throw new StepError("unit", "raw_answer_gone");
      const { description, counts } = pageFactsIn(row)!;
      return keep(context, { kind: "content", address: rest, pageId: row.pageId! }, null, { reading: readingOf(html, about, { description, h1: counts.h1 }) });
    }
    if (what === "files") return keep(context, { kind: "content", address: "files" }, null, (await filesHeld(runId, pages)).held);
    const [said, us, others, sources, valid, disagreements] = await Promise.all([
      wrongStatements(siteId, runId),
      usOf(siteId),
      probes(runId, "cited"),
      citedIn(runId),
      db.$count(answer, and(eq(answer.runId, runId), eq(answer.state, "valid"))),
      openDisagreements(siteId),
    ]);
    const ownCited = new Set(sources.filter(({ url }) => isOwn(url, us.own)).map(({ answerId }) => answerId)).size;
    const held: AnswersHeld = { valid, read: said.read, wrong: said.wrong.length, ownCited, searched: 0, sought: said.wrong.slice(0, 50).map(({ type, value, subject }) => ({ type, value, subject })), onSite: [], disagreements };
    const looked = [...pages, ...others.filter((row) => row.agent === "browser" && row.statusCode === 200 && pageFactsIn(row))];
    held.searched = looked.length;
    for (const row of looked) {
      if (!said.wrong.length) break;
      const { blocks } = contentOf((await htmlOf(row)) ?? "");
      let read: ReturnType<typeof pagePrices> | undefined;
      for (const one of said.wrong.slice(0, 50)) {
        const at = held.onSite.findIndex(({ value, subject }) => value === one.value && subject === one.subject);
        // A place that names the service is better than the first place that says the same.
        const found = held.onSite[at]?.named ? null : whereSaid(blocks, one, () => (read ??= pagePrices(blocks)));
        if (found && (at < 0 || found.named)) held.onSite[at < 0 ? held.onSite.length : at] = { ...one, ...found, page: (row.facts as Partial<ProbeFacts>).asked ?? row.address, rawId: row.rawResponseId };
      }
    }
    return keep(context, { kind: "content", address: "answers" }, null, held);
  },
});

const hash = (value: string) => createHash("sha256").update(value).digest("base64url").slice(0, 12);
export const readingIn = (row: Probe) => (row.facts as { reading?: PageReading }).reading ?? null;
/** The pages whose text was read, ours and those of competitors. */
const readPages = async (runId: string) => (await probes(runId, "content", "firm_content")).filter((row) => !row.problem && (readingIn(row)?.words ?? 0) >= EMPTY_WORDS);
/** The visit that brought the HTML of a page. */
const rawOf = async (runId: string, row: Probe) => (row.kind === "firm_content" ? row : ((await openedPages(runId)).find(({ address }) => address === row.address) ?? row));

const proposeCards: StepDefinition = {
  key: "propose_cards",
  provider: "openrouter",
  needs: ["read_content"],
  atOnce: 4,
  apart: true,
  async units({ runId }) {
    const pages = await readPages(runId);
    if (!pages.length) throw new StepError("skip", "nothing_to_read");
    return pages.map(({ address }) => address);
  },
  async run(address, context) {
    const { siteId, runId, runStepId, signal } = context;
    const row = (await readPages(runId)).find((one) => one.address === address)!;
    const [html, us, { reading }] = await Promise.all([rawOf(runId, row).then(htmlOf), usOf(siteId), current()]);
    if (html === null) throw new StepError("unit", "raw_answer_gone");
    const whole = contentOf(html);
    const text = textOf(whole.blocks).slice(0, CARD_CHARACTERS);
    const isCut = whole.cut || textOf(whole.blocks).length > CARD_CHARACTERS;
    const about = { siteId, runId, address, pageId: row.pageId, firmId: row.firmId, promptVersion: CARD_VERSION };
    const firm = row.firmId ? { name: us.rivals.find(({ id }) => id === row.firmId)?.name ?? "", city: null } : { name: us.brand, city: us.city };
    const question = cardQuestion({ address, title: readingIn(row)!.title, text }, firm);
    try {
      const { result, callId } = await ask(question, { siteId, runStepId, unit: `${address.slice(0, 500)} ${hash(question.input)}`, signal });
      const checked = checkedCard(result, text, isCut);
      const [before] = await db.select({ result: pageCard.result, corrections: pageCard.corrections }).from(pageCard).where(and(eq(pageCard.siteId, siteId), eq(pageCard.address, address), row.pageId ? eq(pageCard.pageId, row.pageId) : eq(pageCard.firmId, row.firmId!), isNotNull(pageCard.result), ne(pageCard.runId, runId))).orderBy(desc(pageCard.at)).limit(1);
      return async (tx) => void (await tx.insert(pageCard).values({ ...about, result: checked, corrections: before ? stillHold(before.corrections, before.result as CheckedCard, checked) : [], model: reading?.id ?? "", modelCallId: callId }));
    } catch (error) {
      if (!(error instanceof StepError) || error.kind !== "unit") throw error;
      return async (tx) => {
        await tx.insert(pageCard).values({ ...about, problem: error.code });
        return "unusable";
      };
    }
  },
};
/** The question to the model takes 200 000 characters with everything around the text, and quotes double when they are written down. */
const CARD_CHARACTERS = 90_000;

const TOPICS_AT_ONCE = 30;
const findAnswers: StepDefinition = {
  key: "find_answers",
  provider: "openrouter",
  needs: ["read_content"],
  atOnce: 2,
  apart: true,
  async units(context) {
    const topics = await topicsBefore(context);
    const own = (await readPages(context.runId)).filter(({ kind }) => kind === "content");
    if (!topics.length || !own.length) throw new StepError("skip", "nothing_to_read");
    // A run begun before an update has units named by their number, which do not say what they answered: the rows do.
    return joinedUnits(context, topics.filter(({ answered }) => !answered).map(({ id }) => id), TOPICS_AT_ONCE);
  },
  async run(unit, context) {
    const { siteId, runId, runStepId, signal } = context;
    const ids = itemsOf(unit);
    // What another unit has answered meanwhile is not asked again.
    const topics = (await topicsBefore(context)).filter(({ id, answered }) => ids.includes(id) && !answered);
    if (!topics.length) return;
    const [rows, { reading }] = await Promise.all([readPages(runId), current()]);
    // Only our own pages: a competitor's sentence never answers for us.
    const own = rows.filter(({ kind }) => kind === "content");
    const pages = await Promise.all(own.map(async (row) => ({ row, blocks: contentOf((await rawOf(runId, row).then(htmlOf)) ?? "").blocks })));
    const whole = pages.map(({ row, blocks }) => ({ address: row.address, text: textOf(blocks) }));
    const texts = shared(whole, CARD_CHARACTERS);
    // "Not answered" cannot be said of text that the model did not see.
    const isCut = whole.some(({ text }, i) => text.length > texts[i].text.length) || own.some((row) => readingIn(row)!.cut);
    const question = topicsQuestion(topics.map((one) => one.question), texts);
    const { result, callId } = await ask(question, { siteId, runStepId, unit: `topics ${hash(`${TOPICS_VERSION} ${question.shared} ${question.input}`)}`, signal });
    const found = new Map(result.topics.map((one) => [one.number, one]));
    return async (tx) => {
      let unsaid = 0;
      const answers = topics.flatMap(({ id }, i): (typeof topicAnswer.$inferInsert)[] => {
        const one = found.get(i + 1);
        const about = { runId, topicId: id, model: reading?.id ?? "", promptVersion: TOPICS_VERSION, modelCallId: callId };
        if (!one) return [];
        const at = one.page === null ? undefined : pages[one.page - 1];
        const judged = stateOf(one, at && { blocks: at.blocks, text: texts[one.page! - 1].text }, isCut);
        if (judged === "unsaid") unsaid++;
        return judged && judged !== "unsaid" ? [{ ...about, ...judged, ...(judged.state !== "no" && { pageId: at!.row.pageId }) }] : [];
      });
      if (answers.length) await tx.insert(topicAnswer).values(answers).onConflictDoNothing();
      if (answers.length + unsaid < topics.length) return "unusable";
    };
  },
};
/**
 * The working questions of customers, as they were when the run began: one added meanwhile waits for the next. One that
 * this run has answered keeps its place whatever is said of it since, and one brought back meanwhile waits too.
 */
async function topicsBefore({ siteId, runId }: Pick<StepContext, "siteId" | "runId">) {
  const [own] = await db.select({ at: run.createdAt }).from(run).where(eq(run.id, runId));
  return db.select({ id: topic.id, question: topic.question, answered: topicAnswer.runId }).from(topic)
    .leftJoin(topicAnswer, and(eq(topicAnswer.topicId, topic.id), eq(topicAnswer.runId, runId)))
    .where(and(eq(topic.siteId, siteId), lte(topic.createdAt, own.at), or(and(inArray(topic.scope, [...WORKING_SCOPES]), or(isNull(topic.backAt), lte(topic.backAt, own.at))), isNotNull(topicAnswer.runId))))
    .orderBy(asc(topic.createdAt), asc(topic.id)).limit(200);
}

export const readingContent = (after: string[], joined: Joined): StepDefinition[] => [readContent(after, joined), proposeCards, findAnswers];
