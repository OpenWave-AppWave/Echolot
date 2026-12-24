import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { db, type Tx } from "@/platform/db/client";
import { fact, page, pageReading, rawResponse, type ReadingKind, site } from "@/platform/db/schema";
import { readWebsite, type WebsiteAnswer, WebsiteError } from "@/platform/net/read-website";
import { type Answer, askNow, storedAnswer } from "@/platform/providers/dataforseo";
import { readRaw } from "@/platform/providers/raw-answer";
import { type StepContext, StepError } from "@/platform/runs/steps";
import { problemOf, structuredData, titleOf, visibleText } from "./html";
import { isEmpty, type PageText, pageText } from "./page-text";
import { wordCount } from "@/lib/text";

/** Words of a cookie notice or of "please wait". */
const NOTICE = 100;
const KEPT = z.object({ address: z.string(), status: z.number(), text: z.string() });
const MB = 1024 * 1024;
/** For all sitemaps of one website together: 50 000 addresses are about 8 MB, and eight pages are wanted. */
export const SITEMAP_BYTES = 20 * MB;
const pack = promisify(gzip);

export type OwnReading = { answer: WebsiteAnswer; error?: undefined } | { answer?: undefined; error: WebsiteError };

/** Our own visit. A website that does not answer is a result too. */
export const visit = (address: string, { signal }: Pick<StepContext, "signal">, maxBytes?: number): Promise<OwnReading> =>
  readWebsite(address, { signal, maxBytes }).then((answer) => ({ answer }), (error: unknown) => {
    if (error instanceof WebsiteError) return { error };
    throw error;
  });

export type Packed = { row: Partial<typeof pageReading.$inferInsert> & { at: Date }; body: Buffer | null; bytes: number };
/** A visit with everything it got, ready to be stored, so that whatever was concluded can be computed again. */
export async function packed({ answer, error }: OwnReading, how: ReadingKind): Promise<Packed> {
  if (!answer) return { row: { problem: error.code, at: new Date() }, body: null, bytes: 0 };
  const { asked, hops, address, status, headers, text, at } = answer;
  const kept = { ...headers };
  delete kept["set-cookie"];
  const body = Buffer.from(JSON.stringify({ asked, hops, address, status, headers: kept, text }));
  const seen = how === "html" ? visibleText(text) : "";
  return { row: { statusCode: status, problem: problemOf(status, seen, wordCount(seen)), title: how === "html" ? titleOf(text) : null, at }, body: await pack(body), bytes: body.length };
}
type Where = { siteId: string; runId: string };
export async function keepVisit(tx: Tx, { siteId, runId }: Where, how: ReadingKind, address: string, { row, body, bytes }: Packed, pageId: string | null = null) {
  const [raw] = body ? await tx.insert(rawResponse).values({ siteId, body, bytes }).returning({ id: rawResponse.id }) : [];
  await tx.insert(pageReading).values({ ...row, siteId, runId, pageId, address, how, rawResponseId: raw?.id }).onConflictDoNothing();
}

/** The body of a visit of this run, or null when it got nothing that may be used. */
export async function visited({ runId }: Pick<Where, "runId">, how: ReadingKind, address: string) {
  const [row] = await db.select().from(pageReading).where(and(eq(pageReading.runId, runId), eq(pageReading.how, how), eq(pageReading.address, address)));
  return row && !row.problem ? (KEPT.safeParse(await readRaw(row.rawResponseId, SITEMAP_BYTES * 2)).data ?? null) : null;
}

/** What the website itself did to the provider's reader; anything else is a trouble of the provider. */
const OF_THE_WEBSITE = ["page_too_short", "page_not_found", "page_too_slow"];
type Text = PageText & { callId: string | null; at: Date };

/** The text of a page as the provider reads it. Always a new visit: a stored one would hide what was corrected since. */
export async function readText(url: string, js: boolean, language: string | null, context: StepContext, unit: string): Promise<Text> {
  let answer: Answer<"page_text">;
  try {
    answer = await askNow({ endpoint: "page_text", params: { url, enable_javascript: js, markdown_view: true, ...(language && { accept_language: language }) }, rhythm: "always_new", repeat: 1 }, { siteId: context.siteId, runStepId: context.runStepId, unit, signal: context.signal });
  } catch (error) {
    if (!(error instanceof StepError) || !OF_THE_WEBSITE.includes(error.code)) throw error;
    return { text: "", statusCode: null, words: 0, problem: error.code, callId: null, at: new Date() };
  }
  return { ...pageText(answer), callId: answer.callId, at: answer.readAt ?? new Date() };
}

export const keepText = (tx: Tx, { siteId, runId }: Where, how: "plain" | "js", address: string, pageId: string, { statusCode, problem, words, callId, at }: Text) =>
  tx.insert(pageReading).values({ siteId, runId, pageId, address, how, statusCode, problem, words: problem ? null : words, callId, at }).onConflictDoNothing();

/** Some of what is known from this page was only there with its scripts. */
export const hasScriptedFacts = async (pageId: string) => (await db.select({ id: fact.id }).from(fact).innerJoin(pageReading, eq(pageReading.id, fact.pageReadingId)).where(and(eq(fact.pageId, pageId), isNull(fact.until), eq(pageReading.how, "js"))).limit(1)).length > 0;

type Reading = typeof pageReading.$inferSelect;
export type PageReadings = { page: typeof page.$inferSelect; html?: Reading; plain?: Reading; js?: Reading };

/** What one run read of every studied page. */
export async function readingsOf(runId: string): Promise<PageReadings[]> {
  const rows = await db.select({ page, reading: pageReading }).from(pageReading).innerJoin(page, eq(page.id, pageReading.pageId)).where(eq(pageReading.runId, runId)).orderBy(page.createdAt, page.address);
  return [...Map.groupBy(rows, (row) => row.page.id).values()].map((of) => ({ page: of[0].page, ...Object.fromEntries(of.map(({ reading }) => [reading.how, reading])) }));
}

const reads = (one: Reading | undefined) => one?.problem === null;
/**
 * The reading a person's view of the page is taken from: without JavaScript, unless there is nothing, or no more than a notice,
 * without it. A page that shows nothing and could not be read with its scripts was not read.
 */
export function usable({ plain, js }: Pick<PageReadings, "plain" | "js">): Reading | null {
  const [without, all] = [reads(plain) ? (plain!.words ?? 0) : 0, reads(js) ? (js!.words ?? 0) : 0];
  if (isEmpty({ words: without, problem: null })) return all ? js! : null;
  return without < NOTICE && all > 3 * without ? js! : plain!;
}
/** The page says nothing until its scripts run, which most assistants never do. */
export const needsJavaScript = ({ plain, js }: Pick<PageReadings, "plain" | "js">) =>
  plain?.problem === null && isEmpty({ words: plain.words ?? 0, problem: null }) && js?.problem === null && js.words! > 2 * plain.words!;

const textOf = async (callId: string) => {
  const answer = (await storedAnswer(callId)) as Answer<"page_text">;
  return { text: pageText(answer).text, rawResponseId: answer.rawResponseId };
};
/** The text and the structured data behind a reading, computed again from what was stored. Data null: the page's HTML was not read. */
export async function contentOf(readings: PageReadings) {
  const reading = usable(readings);
  if (!reading?.callId) return null;
  const { text, rawResponseId } = await textOf(reading.callId);
  const other = [readings.plain, readings.js].find((one) => one && one !== reading && reads(one) && one.callId);
  const html = await visited(readings.html ?? { runId: reading.runId }, "html", readings.page.address);
  return {
    page: readings.page, reading, text, rawResponseId, html: readings.html, data: html && structuredData(html.text),
    /** Everything the page said in this run, with and without its scripts, and how it was read. */
    said: other ? `${text}\n${(await textOf(other.callId!)).text}` : text,
    ways: [reading, other].flatMap((one) => one?.how ?? []),
  };
}

export async function siteOf(siteId: string) {
  const [found] = await db.select().from(site).where(eq(site.id, siteId));
  if (!found) throw new StepError("final", "site_gone");
  return found;
}
