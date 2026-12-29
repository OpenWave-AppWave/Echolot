import { createHash } from "node:crypto";
import { linksOf, plainOf } from "@/lib/markdown";
import { isOwn, type Own, pageOf } from "@/lib/own-address";
import { evened, numbersIn, sentencesOf } from "@/lib/text";
import type { ArticleAsk, ArticleReading, ArticleSource, Vouched } from "@/platform/db/article-schema";

// What stands between a draft and its approval. Code counts it from the text and from what is known now, so an edit by hand is
// held against the same rules as a sentence of the model.

export type Fact = { id: string; type: string; subject: string | null; value: string };
export type Text = { title: string; description: string; body: string };
export type Finding = {
  code: "number" | "link" | "bare_link" | "mail" | "source_missing" | "source_unread" | "fact_ended" | ArticleReading["claims"][number]["why"];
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

const FOUND = ({ state }: ArticleSource) => state === "found";
/** Of the text and of all it may rest on: a reading holds only while neither changes. */
export const hashOf = ({ title, description, body }: Text, { facts, asks, sources }: Pick<Known, "facts" | "asks" | "sources">) =>
  createHash("sha256").update(JSON.stringify([title, description, body, facts.map(({ id, subject, value }) => [id, subject, value]).sort(), asks.map(({ key, answer }) => [key, answer]), sources.filter(FOUND).map(({ url, quote }) => [url, quote])])).digest("base64url").slice(0, 22);
/** Every sentence that a reader or a search result shows, once. */
export const sentencesIn = ({ title, description, body }: Text) => [...new Set([title, description, plainOf(body)].flatMap(sentencesOf))];

/** Many websites make a link of an address in plain words, each by its own rules. So a web address has to be written as a link, which is checked, and an e-mail address has to stand, whole, in what the text rests on. */
const WEB = /(?:(?:https?|ftp):|[/\\]{2}|www\.)\S+/gi;
/** A title and a description are plain words, so a mark of a link in them is one too. */
const MARKED = /\]\(\S*|<[a-z/!]\S*/gi;
const MAIL = /[^\s<>()[\]"@:]{1,64}@[^\s<>()[\]"@]{1,255}/g;
const trimmed = (one: string) => one.replace(/[.,:;!?*_)\]"]+$/, "");
/** The whole word around an at sign, without the marks of a sentence about it. */
const mailsIn = (words: string) => words.split(/\s+/).filter((one) => /[^@]@./.test(one)).map((one) => one.replace(/^[("'„“«]+/, "").replace(/[.,:;!?)\]"'”»]+$/, ""));

export function findingsOf(text: Text, { question, facts, asks, sources, pages, own, vouched, reading, isLapsed }: Known): Finding[] {
  const held = [question, ...facts.flatMap(({ subject, value }) => [subject ?? "", value]), ...asks.map(({ answer }) => answer ?? ""), ...sources.filter(FOUND).map(({ quote }) => quote)];
  const known = new Set(held.flatMap(numbersIn));
  const sentences = sentencesIn(text);
  const numbers = sentences.flatMap((about): Finding[] => {
    const missing = [...new Set(numbersIn(about).filter((one) => !known.has(one)))];
    return missing.length ? [{ code: "number", about, numbers: missing }] : [];
  });
  const home = `https://${own[0].host}/`;
  const ours = new Set(pages.map((one) => pageOf(new URL(one, home).href)));
  const outside = new Set(sources.map(({ url }) => pageOf(url)));
  const isKnown = (address: string) => {
    const url = new URL(address, home).href;
    return outside.has(pageOf(url)) || (isOwn(url, own) && ours.has(pageOf(url)));
  };
  const words = [text.title, text.description, plainOf(text.body)].join("\n");
  const mails = new Set(held.flatMap((one) => (one.match(MAIL) ?? []).map(trimmed)));
  const links: Finding[] = [
    ...[...new Set(linksOf(text.body))].filter((one) => !isKnown(one)).map((about) => ({ code: "link" as const, about })),
    ...[...new Set([...(words.match(WEB) ?? []), ...(`${text.title}\n${text.description}`.replace(WEB, " ").match(MARKED) ?? [])].map(trimmed))].map((about) => ({ code: "bare_link" as const, about })),
    ...[...new Set(mailsIn(words.replace(WEB, " ")))].filter((one) => !mails.has(one)).map((about) => ({ code: "mail" as const, about })),
  ];
  // A reading of another text or of other material says nothing.
  const claims = reading?.of === hashOf(text, { facts, asks, sources }) ? reading.claims.filter(({ sentence }) => sentences.includes(sentence) && !vouched.some((one) => one.sentence === sentence)) : [];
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
/** Whether this very text was read against what is known now, and its sources were looked at lately. */
export const isRead = (text: Text, known: Pick<Known, "reading" | "facts" | "asks" | "sources">, now = new Date()) => known.reading?.of === hashOf(text, known) && !known.sources.some((one) => isDueSource(one, now));

/** The facts to watch: when one of them ends, the text may not be true any more. One without a number may stand there in other words, so it always counts. */
export function factsIn(text: Text, facts: Fact[]): string[] {
  const numbers = new Set(sentencesIn(text).flatMap(numbersIn));
  return facts.filter(({ value }) => { const own = numbersIn(value); return !own.length || own.some((one) => numbers.has(one)); }).map(({ id }) => id);
}

const LIKE = 0.6;
/** Fewer words stand on any page by chance. */
const WORDS = 5;
const WORDS_REMOVED = 3;
/** Letters and figures alone: a page sets signs, spaces and links its own way. */
const plain = (text: string) => ` ${(evened(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ")} `;
const wordsIn = (text: string) => plain(text).trim().split(" ").length;
const says = (sentence: string, most: number) => wordsIn(sentence) >= most || numbersIn(sentence).length > 0;
type Shown = Pick<Text, "title" | "body">;
/**
 * How much of the text stands on a page, and the sentences that keep the page from saying the same. `before`: the text that was
 * published there; then every new sentence has to be there and every removed one gone.
 */
export function heldAgainst(text: Shown, page: string, before: Shown | null = null) {
  // A theme may show the title its own way, so it counts only when it was changed.
  const partsOf = ({ title, body }: Shown) => [...new Set([...(before && before.title !== text.title ? sentencesOf(title) : []), ...sentencesOf(plainOf(body))])];
  const [all, old] = [partsOf(text), before ? partsOf(before) : []];
  const [seen, own] = [plain(page), plain(all.join(" "))];
  const isThere = (one: string) => seen.includes(plain(one));
  const long = all.filter((one) => wordsIn(one) >= WORDS);
  return {
    isSame: long.length > 0 && long.filter(isThere).length / long.length >= LIKE,
    differs: [
      ...all.filter((one) => !isThere(one) && (says(one, WORDS) || (before && !old.includes(one)))),
      ...old.filter((one) => says(one, WORDS_REMOVED) && !own.includes(plain(one)) && isThere(one)),
    ],
  };
}
