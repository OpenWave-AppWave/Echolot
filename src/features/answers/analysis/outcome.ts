import { type Own, isOwn } from "@/lib/own-address";
import { loose } from "@/lib/text";
import type { AnswerBasis, LocalBusiness, Recommended, Treatment, Verdict } from "@/platform/db/answer-kinds";
import { detect, isNamed, type Match, mentions, type Names } from "./detect";

/** What is known about one valid answer: its own words, what a model read in it and what a person said about it. */
export type Given = {
  text: string;
  businesses: LocalBusiness[];
  sources: { url: string; host: string; cited: boolean }[];
  basket: "brand" | "buying" | "informational";
  /** Null: nobody read it yet, or it could not be read. */
  reading: { refused: boolean; treatment: Treatment; recommended: Recommended[]; verdicts: (Verdict | null)[] } | null;
  isUs: boolean | null;
};
export type Firm = { names: Names; own: Own; /** Websites of others with a like name. */ notUs: string[] };

/**
 * `ours`: it speaks of our firm. `unknown`: it names the firm only to say that it knows nothing. `collision`: it speaks of
 * another firm of that name. `uncertain`: the name is there and nothing shows whose it is. `refused` and `unread` say nothing.
 */
type Standing = "ours" | "unknown" | "collision" | "uncertain" | "absent" | "refused" | "unread";
export type Outcome = { standing: Standing; described: boolean; recommended: boolean; first: boolean; /** Among the firms it offers, from 1. */ place: number | null; /** One of our addresses is a source of the answer. */ cited: boolean; /** Our pages were found and not used. */ found: boolean; list: string[]; matches: Match[] };

const LINKS = /https?:\/\/[^\s)>\]"]+/g;
/** The addresses an answer names as its sources, in its list of sources or as links in its text. */
export const citedBy = ({ text, sources }: Pick<Given, "text" | "sources">) => [...sources.flatMap(({ cited, url }) => (cited ? [url] : [])), ...(text.match(LINKS) ?? []).map((url) => url.replace(/[.,;:!?*'’”»]+$/, ""))];
/** Whether an answer names such an address as a source. */
export const cites = (given: Pick<Given, "text" | "sources">, isIt: (url: string) => boolean) => citedBy(given).some(isIt);

/** Whether a card is that of our firm: by its address first, and by its title. */
const isOurCard = ({ title, url }: LocalBusiness, { names, own, notUs }: Firm) => (url && notUs.some((host) => isOwn(url, [{ host, basePath: "" }])) ? false : (url && isOwn(url, own)) || isNamed(detect(title, names, true)));

/** Whether an answer may speak of our firm: only then does its reading need the firm and the register. A person's word goes first; without one, a name nobody can place counts as ours here. */
export const mayBeOurs = ({ text, businesses, sources, basket, isUs }: Omit<Given, "reading">, firm: Firm) =>
  isUs ?? (detect(text, firm.names, basket === "brand").some(({ why }) => why !== "not_us") || businesses.some((card) => isOurCard(card, firm)) || cites({ text, sources }, (url) => isOwn(url, firm.own)));

export function outcomeOf({ text, businesses, sources, basket, reading, isUs }: Given, firm: Firm): Outcome {
  const { names, own } = firm;
  const matches = detect(text, names, basket === "brand");
  const cited = cites({ text, sources }, (url) => isOwn(url, own));
  const found = !cited && sources.some((one) => isOwn(one.url, own));
  const isOurName = (name: string) => isNamed(detect(name, names, true));
  // The model may shorten a name that the text writes in full: when every mention is somebody else's, so is the short one.
  const isOthers = matches.length > 0 && matches.every(({ why }) => why === "not_us");
  const ourCard = (card: LocalBusiness) => isOurCard(card, firm);
  const cards = businesses.filter(({ title }) => !reading?.recommended.some(({ name }) => loose(name) === loose(title)));
  // The cards of local firms stand beside the text and are offered like the rest.
  const list = [...(reading?.recommended.map(({ name }) => name) ?? []), ...cards.map(({ title }) => title)];
  const place = [...(reading?.recommended.map(({ name }) => !isOthers && isOurName(name)) ?? []), ...cards.map(ourCard)].indexOf(true);
  const said = { cited, found, list, matches };
  const nothing = { ...said, described: false, recommended: false, first: false, place: null };
  if (!reading) return { ...nothing, standing: "unread" };
  if (reading.refused && !list.length) return { ...nothing, standing: "refused" };
  const named = isNamed(matches) || place >= 0 || businesses.some(ourCard);
  if (isUs === false) return { ...nothing, standing: named ? "collision" : "absent" };
  if (isUs === null && reading.treatment === "other_firm") return { ...nothing, standing: "collision" };
  if (isUs === null && !named) return { ...nothing, standing: matches.some(({ why }) => why === "not_us") ? "collision" : "absent" };
  if (reading.treatment === "unknown") return { ...nothing, standing: "unknown" };
  const isShown = isUs || cited || found || businesses.some(({ url }) => url && isOwn(url, own)) || reading.verdicts.includes("correct") || mentions(text, ...names.context);
  if (!isShown) return { ...nothing, standing: "uncertain" };
  return { ...said, standing: "ours", described: reading.treatment === "described" || (isUs === true && reading.treatment === "other_firm"), recommended: place >= 0, first: place === 0, place: place < 0 ? null : place + 1 };
}

/** An answer that names no source although it searched belongs to those that searched. */
export type Side = "searched" | "memory";
export const sideOf = (basis: AnswerBasis): Side => (basis === "memory" ? "memory" : "searched");
