import { and, asc, eq, inArray, isNotNull, isNull, lte, or } from "drizzle-orm";
import { EMPTY_WORDS } from "@/lib/html";
import { db } from "@/platform/db/client";
import { WORKING_SCOPES } from "@/platform/db/question-kinds";
import { type CardCorrection, firm, page, pageCard, providerCall, run, site, siteProbe, topic, topicAnswer, type TopicState } from "@/platform/db/schema";
import type { Seen } from "../contradiction";
import type { Proof } from "../material";
import { seenBy } from "../sightings";
import type { PageKind } from "@/lib/routes";
import type { ProbeFacts } from "../probe";
import { type Card, cardOf, type CheckedCard, type Correction } from "./card";
import type { AnswersHeld, FilesHeld } from "./held";
import type { PageReading } from "./page-reading";
import type { CrawlFacts, Lighthouse } from "./reads";

/** How a page did in every measurement of one run. Points are the middle one; `spread` is from the lowest to the highest. */
export type Measured = { times: number; versions: string[]; performance: number | null; accessibility: number | null; spread: [number, number] | null; values: Lighthouse[]; rawId: string | null; at: Date };
export type ContentPage = {
  id: string | null;
  address: string;
  url: string;
  kind: PageKind;
  status: number | null;
  problem: string | null;
  reading: PageReading | null;
  rawId: string | null;
  /** The whole page, when code could count and the model was asked. */
  card: { id: string; card: Card; goal: string | null; read: CheckedCard | null; problem: string | null } | null;
  lighthouse: Measured | null;
  /** Its title and structured data come from a tag manager's script. */
  tagManager: boolean;
};
export type CitedPage = { firmId: string; url: string; answers: number; problem: string | null; status: number | null; reading: PageReading | null; rawId: string | null; card: ContentPage["card"]; lighthouse: Measured | null };
export type TopicNow = { id: string; question: string; state: TopicState | null; page: string | null; quote: string | null; missing: string | null };
export type Content = {
  pages: ContentPage[];
  firms: CitedPage[];
  files: FilesHeld | null;
  answers: AnswersHeld | null;
  /** Every question that stood in the bank when the run began and is not set aside; one brought back later waits for the next run. Null: it was not read against the pages. */
  topics: TopicNow[];
  crawl: { facts: CrawlFacts; rawId: string | null; at: Date } | null;
  pictures: { id: string; screen: "phone" | "wide"; address: string; at: Date }[];
  /** Whether the whole sitemap was read, and what it names. */
  sitemap: { total: number; partly: boolean; /** Whether it names a page about the firm, and one for the contact. */ about?: boolean; contact?: boolean } | null;
  seen?: Seen | null;
};

const middle = (values: (number | null)[]) => {
  const all = values.filter((one) => one !== null).sort((a, b) => a - b);
  return all.length ? all[Math.floor((all.length - 1) / 2)] : null;
};
type Row = typeof siteProbe.$inferSelect;
function measuredOf(rows: Row[]): Measured | null {
  const good = rows.filter(({ problem }) => !problem);
  if (!good.length) return null;
  const values = good.map(({ facts }) => facts as unknown as Lighthouse);
  const points = values.flatMap(({ performance }) => performance ?? []);
  const performance = middle(points);
  return { times: values.length, versions: [...new Set(values.map(({ version }) => version))], performance, accessibility: middle(values.map(({ accessibility }) => accessibility)), spread: points.length > 1 ? [Math.min(...points), Math.max(...points)] : null, values, rawId: good[values.findIndex((one) => one.performance === performance)]?.rawResponseId ?? good[0].rawResponseId, at: good.at(-1)!.at };
}

/** What one run stored of the pages. Null when it read none. */
export { measuredOf };

export async function contentOfRun(siteId: string, runId: string) {
  const [[about], [own], rows, pages, cards] = await Promise.all([
    db.select({ displayUrl: site.displayUrl }).from(site).where(eq(site.id, siteId)),
    db.select({ at: run.createdAt }).from(run).where(eq(run.id, runId)),
    db.select().from(siteProbe).where(and(eq(siteProbe.runId, runId), inArray(siteProbe.kind, ["page", "sitemap", "content", "lighthouse", "picture", "crawl", "firm_content", "firm_lighthouse"]))).orderBy(asc(siteProbe.at)),
    db.select({ id: page.id, kind: page.kind }).from(page).where(eq(page.siteId, siteId)),
    db.select().from(pageCard).where(eq(pageCard.runId, runId)),
  ]);
  const of = (kind: Row["kind"]) => rows.filter((row) => row.kind === kind);
  if (!about || !own || !of("content").length) return null;
  const topics = await db.select({ id: topic.id, question: topic.question, answer: topicAnswer }).from(topic).leftJoin(topicAnswer, and(eq(topicAnswer.topicId, topic.id), eq(topicAnswer.runId, runId))).where(and(eq(topic.siteId, siteId), lte(topic.createdAt, own.at), or(isNull(topic.scope), inArray(topic.scope, [...WORKING_SCOPES])), or(isNull(topic.backAt), lte(topic.backAt, own.at), isNotNull(topicAnswer.runId)))).orderBy(asc(topic.createdAt), asc(topic.id));
  const isAnswered = topics.some(({ answer }) => answer);
  const lights = Map.groupBy([...of("lighthouse"), ...of("firm_lighthouse")], ({ address }) => address.slice(address.indexOf(" ") + 1));
  const cardFor = (address: string, pageId: string | null, reading: PageReading | null): ContentPage["card"] => {
    const row = cards.find((one) => one.address === address);
    // What code counts stands even when the model never answered.
    if (!reading || reading.words < EMPTY_WORDS) return null;
    const read = (row?.result ?? null) as CheckedCard | null;
    // Only a full answer counts, and nobody can say "none" while a question waits.
    const answers = !pageId || !isAnswered ? null : topics.some(({ answer }) => answer?.pageId === pageId && answer.state === "yes") ? true : topics.every(({ answer }) => answer) ? false : null;
    return { id: row?.id ?? "", goal: read?.goal ?? null, read, problem: row?.problem ?? null, card: cardOf(read, countedFrom(reading, answers), (row?.corrections ?? []) as CardCorrection[] as Correction[], row?.at ?? own.at) };
  };
  const readingIn = (row: Row | undefined) => (row?.facts as { reading?: PageReading } | undefined)?.reading ?? null;
  const content: Content = {
    seen: await seenBy(siteId, runId),
    pages: of("page").filter((row) => row.agent === "browser" && row.pageId).map((row): ContentPage => {
      const reading = readingIn(rows.find((one) => one.kind === "content" && one.address === row.address));
      return { id: row.pageId, address: row.address, url: new URL(row.address, about.displayUrl).href, kind: pages.find(({ id }) => id === row.pageId)?.kind ?? "other", status: row.statusCode, problem: row.problem, reading, rawId: row.rawResponseId, card: cardFor(row.address, row.pageId, reading), lighthouse: measuredOf(lights.get(row.address) ?? []), tagManager: (row.facts as Partial<ProbeFacts>).page?.tagManager ?? false };
    }).sort((a, b) => Number(b.kind === "home") - Number(a.kind === "home") || a.address.localeCompare(b.address)),
    firms: of("firm_content").map((row): CitedPage => {
      const reading = readingIn(row);
      return { firmId: row.firmId!, url: row.address, answers: (row.facts as { answers?: number }).answers ?? 0, problem: row.problem, status: row.statusCode, reading, rawId: row.rawResponseId, card: cardFor(row.address, null, reading), lighthouse: measuredOf(lights.get(row.address) ?? []) };
    }).sort((a, b) => b.answers - a.answers || a.url.localeCompare(b.url)),
    files: (rows.find((row) => row.kind === "content" && row.address === "files")?.facts as FilesHeld | undefined) ?? null,
    answers: (rows.find((row) => row.kind === "content" && row.address === "answers")?.facts as AnswersHeld | undefined) ?? null,
    topics: topics.map(({ id, question, answer }) => ({ id, question, state: answer?.state ?? null, page: rows.find((row) => row.kind === "page" && row.pageId === answer?.pageId && answer?.pageId)?.address ?? null, quote: answer?.quote ?? null, missing: answer?.missing ?? null })),
    crawl: of("crawl").filter(({ problem }) => !problem).map((row) => ({ facts: row.facts as unknown as CrawlFacts, rawId: row.rawResponseId, at: row.at }))[0] ?? null,
    pictures: of("picture").filter(({ rawResponseId }) => rawResponseId).map(({ id, address, at }) => ({ id, screen: address.startsWith("phone ") ? "phone" : "wide", address: address.slice(address.indexOf(" ") + 1), at })),
    sitemap: ((of("sitemap").find(({ address }) => address === "sitemap")?.facts as { about?: Content["sitemap"] } | undefined)?.about) ?? null,
  };
  const callIds = [...new Set(rows.flatMap(({ callId }) => callId ?? []))];
  const calls = callIds.length ? await db.select({ id: providerCall.id, endpoint: providerCall.endpoint, parameters: providerCall.parameters }).from(providerCall).where(inArray(providerCall.id, callIds)) : [];
  const proofs = new Map<string, Proof>(rows.flatMap((row) => {
    if (!row.rawResponseId) return [];
    const call = calls.find(({ id }) => id === row.callId);
    return [[row.rawResponseId, call ? { tool: call.endpoint, measuredAt: row.at, parameters: call.parameters ?? {} } : { tool: "read_website", measuredAt: row.at, parameters: { url: (row.facts as Partial<ProbeFacts>).asked ?? row.address, status: row.statusCode, final: row.finalAddress, agent: row.agent } }]];
  }));
  const names = content.firms.length ? await db.select({ id: firm.id, name: firm.name }).from(firm).where(inArray(firm.id, content.firms.map(({ firmId }) => firmId))) : [];
  return { content, proofs, firms: new Map(names.map(({ id, name }) => [id, name])), pageIds: new Map(content.pages.flatMap(({ id, address }) => (id ? [[address, id] as const] : []))) };
}

/** What code counts for the card of one page. */
export const countedFrom = (reading: PageReading, answersBank: boolean | null) => {
  const { offers } = reading;
  const differs = offers.find(({ state }) => state === "differs");
  return { faq: reading.faq.examples, answersBank, praise: reading.praise, marks: reading.marks, prices: { agree: offers.filter(({ state }) => state === "agree").length, unsure: offers.filter(({ state }) => state === "maybe" || state === "absent" || state === "open").length, differs: differs ? `${differs.said} / ${differs.page?.said}` : null }, dates: [...reading.dates], years: reading.years };
};
