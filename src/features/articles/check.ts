import { createHash } from "node:crypto";
import { linksOf, plainOf } from "@/lib/markdown";
import { isOwn, type Own, pageOf } from "@/lib/own-address";
import { evened, numbersIn, sentencesOf, stands } from "@/lib/text";
import type { ArticleAsk, ArticleReading, ArticleSource, Vouched } from "@/platform/db/article-schema";

// What stands between a draft and its approval. Code counts it from the text and from what is known now, so an edit by hand is
// held against the same rules as a sentence of the model.

export type Fact = { id: string; type: string; subject: string | null; value: string };
export type Text = { title: string; description: string; body: string };
export type Finding = {
  code: "number" | "link" | "source_missing" | "source_unread" | "fact_ended" | ArticleReading["claims"][number]["why"];
  /** The sentence, the address or the quote it is about. */
  about: string;
  /** The numbers that nothing holds. */
  numbers?: string[];
};
export type Known = {
  question: string;
  facts: Fact[];
  asks: ArticleAsk[];
  sources: ArticleSource[];
  /** Pages of the website that the app knows. */
  pages: string[];
  own: Own;
  vouched: Vouched[];
  reading: ArticleReading | null;
  /** The text rests on facts that hold no more. */
  isLapsed: boolean;
};

export const EXPERIENCE = "case";
/** Without the firm's own experience the text would say what everybody says. */
export const hasExperience = (asks: ArticleAsk[]) => asks.some(({ key, answer }) => key === EXPERIENCE && !!answer);
/** Every question has an answer, or somebody said that they do not know. */
export const isAnswered = (asks: ArticleAsk[]) => asks.every(({ answer, isUnknown }) => !!answer || isUnknown);

export const hashOf = ({ title, description, body }: Text) => createHash("sha256").update(JSON.stringify([title, description, body])).digest("base64url").slice(0, 22);
/** Every sentence that a reader or a search result shows, once. */
export const sentencesIn = ({ title, description, body }: Text) => [...new Set([title, description, plainOf(body)].flatMap(sentencesOf))];

const FOUND = ({ state }: ArticleSource) => state === "found";

export function findingsOf(text: Text, { question, facts, asks, sources, pages, own, vouched, reading, isLapsed }: Known): Finding[] {
  const known = new Set([question, ...facts.flatMap(({ subject, value }) => [subject ?? "", value]), ...asks.map(({ answer }) => answer ?? ""), ...sources.filter(FOUND).map(({ quote }) => quote)].flatMap(numbersIn));
  const sentences = sentencesIn(text);
  const numbers = sentences.flatMap((about): Finding[] => {
    const missing = [...new Set(numbersIn(about).filter((one) => !known.has(one)))];
    return missing.length ? [{ code: "number", about, numbers: missing }] : [];
  });
  const home = `https://${own[0].host}/`;
  const ours = new Set(pages.map((one) => pageOf(new URL(one, home).href)));
  const outside = new Set(sources.map(({ url }) => pageOf(url)));
  const links = [...new Set(linksOf(text.body))].flatMap((about): Finding[] => {
    const url = new URL(about, home).href;
    return outside.has(pageOf(url)) || (isOwn(url, own) && ours.has(pageOf(url))) ? [] : [{ code: "link", about }];
  });
  // Only what stands in this very text; a reading of an older one says nothing.
  const claims = reading?.of === hashOf(text) ? reading.claims.filter(({ sentence }) => sentences.includes(sentence) && !vouched.some((one) => one.sentence === sentence)) : [];
  return [
    ...(isLapsed ? [{ code: "fact_ended" as const, about: "" }] : []),
    ...numbers, ...links,
    ...sources.flatMap(({ state, url }): Finding[] => (state === "missing" ? [{ code: "source_missing", about: url }] : state === "unread" ? [{ code: "source_unread", about: url }] : [])),
    ...claims.map(({ sentence, why }): Finding => ({ code: why, about: sentence })),
  ];
}

const DAY = 86_400_000;
const SOURCE_DAYS = 7;
/** A source is looked at again before an approval when the last look is older than a week. */
export const isDueSource = ({ at }: ArticleSource, now = new Date()) => !at || now.getTime() - Date.parse(at) > SOURCE_DAYS * DAY;
/** Whether this very text was read and its sources were looked at lately. */
export const isRead = (text: Text, { reading, sources }: Pick<Known, "reading" | "sources">, now = new Date()) => reading?.of === hashOf(text) && !sources.some((one) => isDueSource(one, now));

/** The facts whose words or numbers stand in the text: when one of them ends, the text is not true any more. */
export function factsIn(text: Text, facts: Fact[]): string[] {
  const all = sentencesIn(text).join("\n");
  const numbers = new Set(numbersIn(all));
  return facts.filter(({ value }) => { const own = numbersIn(value); return own.length ? own.every((one) => numbers.has(one)) : stands(value, all); }).map(({ id }) => id);
}

const LIKE = 0.6;
/** Fewer words stand on any page by chance. */
const WORDS = 5;
/** Letters and figures alone: a page sets signs, spaces and links its own way. */
const plain = (text: string) => ` ${(evened(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ")} `;
/** How much of the text stands on a page, and the sentences that do not. */
export function heldAgainst({ body }: Pick<Text, "body">, page: string) {
  const all = [...new Set(sentencesOf(plainOf(body)))].filter((one) => plain(one).split(" ").length > WORDS + 1);
  const seen = plain(page);
  const differs = all.filter((one) => !seen.includes(plain(one)));
  return { isSame: all.length > 0 && (all.length - differs.length) / all.length >= LIKE, differs };
}
