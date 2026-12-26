import { createHash } from "node:crypto";
import { dataBlocks, languageOf, titleOf } from "@/lib/html";
import { evened, numbersIn, sentencesOf, stands, wordCount, wordsOf } from "@/lib/text";
import { isSamePrice, priceIn } from "@/lib/terms";
import type { PageElement } from "./card";
import { dataOf, isUnseen, type PageData } from "./data";
import { type LanguageMark, marksIn, praiseIn } from "./language";
import { amountsSaid, heldAgainst, type Offer, pagePrices, type PagePrice, saysMoney } from "./prices";
import { type Block, contentOf, type Faq, faqOf, type PageContent, skippedAt } from "./walk";

// Everything code finds on one page. It is stored, so that no screen has to unpack the page again.

/** A row of the register, as far as a page can be held against it. */
type Registered = { id: string; type: string; subject: string | null; value: string; /** A person or the model stands behind it. A sentence that code only collected covers nothing. */ isKnown: boolean };
export type About = { language: string | null; services: string[]; city: string | null; phones: string[]; register: Registered[] };

const SHOWN = 20;
const LONGEST = 500;
export type Some<T = string> = { count: number; examples: T[] };
const some = <T>(all: T[], most = SHOWN): Some<T> => ({ count: all.length, examples: all.slice(0, most) });

type OfferSeen = { said: string; name: string | null; state: "agree" | "open" | "differs" | "maybe" | "absent"; /** What people read. */ page: { said: string; sentence: string } | null };
/** Raised when prices are read another way, so that a run that went on through an upgrade is read again. */
export const PRICES_READ = 2;
export type PageReading = {
  /** Which reading of prices made it; older ones say none. */
  pricesRead?: number;
  words: number;
  /** The page says more than was read. */
  cut: boolean;
  language: string | null;
  title: string | null;
  description: string | null;
  h1: number;
  skipped: string | null;
  main: number;
  faq: Some<Faq>;
  /** Questions whose answer is not in the HTML. */
  faqEmpty: string[];
  tables: number;
  notLinks: Some; nameless: Some; unlabelled: Some;
  images: { all: number; withoutAlt: Some };
  contacts: string[];
  files: Some<{ address: string; text: string }>;
  /** Links whose words say nothing of where they lead. */
  emptyLinks: Some;
  /** Where its links lead, for the page about the firm and the contact. */
  links: { address: string; text: string }[];
  outOfSight: Some;
  breadcrumbs: boolean;
  dates: string[]; authors: string[];
  /** What the text itself seems to say of the author and the date. */
  written: { author: boolean; date: boolean };
  years: { year: number; sentence: string }[];
  marks: LanguageMark[] | null;
  praise: { word: string; sentence: string }[] | null;
  /** `said`: the first sentence with any amount of money, exact or not. */
  prices: { count: number; first: string | null; said: string | null };
  /** Sentences that give a figure about the offer. */
  figures: number;
  /** Marks of its sentences without the names in them, to tell a page from its copy for another city. */
  shape: string[];
  data: PageData;
  offers: OfferSeen[];
  ratingUnseen: boolean;
  /** Questions of the structured data that no visitor sees. */
  faqUnseen: string[];
  /** What a visitor sees of opinions: stars or a number of them. */
  reviews: string | null;
  elements: PageElement[];
  titleHas: { length: number; service: boolean; city: boolean; number: boolean } | null;
  descriptionHas: { length: number; service: boolean; city: boolean; number: boolean } | null;
  /** Rows of the register that stand here, and those of the page's own service that do not. */
  facts: { here: string[]; missing: Some<{ id: string; type: string; value: string }> };
  /** Sentences with a number that the register does not know. */
  unregistered: Some;
};

const EMPTY = /^(?:kliknij(?: tutaj)?|tutaj|tu|więcej|czytaj (?:więcej|dalej)|dowiedz się więcej|zobacz(?: więcej)?|sprawdź|szczegóły|click here|here|more|read more|learn more|see more|details|link)[ .…→»>]*$/i;
// A stranger wrote the text: every repeat is bounded and no match starts inside a number.
const REVIEWS = /(?<!\d)(?:\d[.,]\d ?(?:\/ ?5|★|gwiazd\p{L}{0,8}|stars?)|\d{1,7} (?:opini\p{L}{0,8}|recenzj\p{L}{0,8}|reviews?|ratings?))|★{3,10}/iu;
/** The first words about opinions, with what stands around them in the same sentence. */
function reviewsIn(text: string) {
  const found = REVIEWS.exec(text);
  if (!found) return null;
  const end = found.index + found[0].length;
  return evened(`${text.slice(Math.max(0, found.index - 60), found.index).split(/[.\n]/).at(-1)}${found[0]}${text.slice(end, end + 60).split(/[.\n]/)[0]}`);
}
const YEAR = /(?<!\d)(20[12]\d)(?!\d)/g;
/** A year that says since when, not how fresh. */
const FOUNDED = /©|\(c\)|copyright|wszelkie prawa|all rights reserved|założ|istniej|działamy od|since|established|founded|od \d{4} (?:r\.|roku)/iu;
/** Numbers that say where the firm is or how it is registered. */
const NOT_A_FIGURE = /(?<!\p{L})(?:NIP|REGON|KRS|BDO)[ :]{0,4}[\d -]{6,20}|(?<!\p{L})(?:[Uu]l|[Aa]l|[Pp]l|[Oo]s)\. {0,3}\p{Lu}[\p{L} .-]{0,60}\d{1,4}[a-z]?(?: ?\/ ?\d{1,4})?/gu;
/** An author or a date written in plain words, which nothing marks as such. */
const BYLINE = /(?<!\p{L})(?:[Aa]utor(?:ka)?|[Aa]uthor|[Nn]apisał[a]?|[Bb]y)[ :]{1,3}\p{Lu}\p{L}{1,30}/u;
const DATED = /(?<!\d)(?:\d{1,2}[./-]\d{1,2}[./-]20\d\d|20\d\d-\d\d-\d\d|\d{1,2} (?:stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|września|października|listopada|grudnia|january|february|march|april|may|june|july|august|september|october|november|december) 20\d\d)(?!\d)/iu;
const priceSaid = (price: PagePrice) => `${price.low === price.high ? price.low : [price.low, price.high].map((one) => one ?? "…").join(" - ")} ${price.currency ?? ""}`.trim();

/** The text of a page as a reader without scripts gets it. */
export const textOf = (blocks: Block[]) => blocks.map(({ text }) => text).join("\n");

function elementsOf(page: PageContent, faq: Faq[], prices: PagePrice[], offers: Offer[], title: string | null, description: string | null, about: About): PageElement[] {
  const text = textOf(page.blocks);
  const priceFile = page.files.find(({ address, text: words }) => PRICES.test(`${address} ${words}`));
  const phone = about.phones.find((one) => text.replace(/\D/g, "").includes(one.replace(/\D/g, "").slice(-9)));
  const answered = faq.filter(({ answer }) => answer);
  const said = page.blocks.flatMap((block) => sentencesOf(block.text)).find(saysMoney)?.slice(0, 300);
  // How long a title is says nothing sure; only its lack does.
  const there = (value: string | null): Pick<PageElement, "state" | "quote"> => ({ state: value ? "present" : "missing", quote: value });
  return [
    { key: "price", ...(prices.length ? { state: "present", quote: prices[0].sentence } : said ? { state: "present", quote: said } : offers.length || priceFile ? { state: "broken", quote: offers[0]?.said ?? priceFile!.address } : { state: "missing", quote: null }) },
    { key: "faq", state: answered.length > 1 ? "present" : faq.length ? "broken" : "missing", quote: (answered[0] ?? faq[0])?.question ?? null },
    { key: "title", ...there(title) },
    { key: "description", ...there(description) },
    { key: "contact", state: page.contacts.length || phone ? "present" : "missing", quote: page.contacts[0] ?? phone ?? null },
  ];
}
export const PRICES = /cennik|pricing|price-?list|preisliste|\bceny\b/i;

/** `head`: the title and the description as the first look at the page stored them. */
export function readingOf(html: string, about: About, head: { description: string | null; h1: number }): PageReading {
  const page = contentOf(html);
  const text = textOf(page.blocks);
  const [title, language] = [titleOf(html), languageOf(html) ?? about.language];
  const faq = faqOf(page.blocks);
  const prices = pagePrices(page.blocks);
  const data = dataOf(dataBlocks(html));
  const sentences = page.blocks.flatMap((block) => sentencesOf(block.text));
  const isThere = wordsOf(text);
  const isKnown = language === "pl" || language === "en";
  const described = (value: string | null) => value && { length: value.length, service: about.services.some((one) => stands(one, value)), city: !!about.city && stands(about.city, value), number: /\d/.test(value) };
  // The page of a service is the one that names it in its title or its first heading.
  const top = [title, page.blocks.find(({ kind, level }) => kind === "heading" && level === 1)?.text].filter(Boolean).join(" ");
  const own = about.services.filter((one) => stands(one, top));
  // "1 500" and "1500" are one number.
  const joined = (value: string) => value.replace(/(?<=\d)[ \u00a0\u202f](?=\d{3}(?!\d))/g, "");
  const isThereJoined = wordsOf(joined(text));
  const isPriceThere = (value: string) => {
    const asked = priceIn(value);
    return !!asked && prices.some((one) => isSamePrice(one, asked));
  };
  const here = about.register.filter(({ type, value }) => isThere(value) || isThereJoined(joined(value)) || (type === "price" && isPriceThere(value)));
  const missing = about.register.filter((one) => one.isKnown && one.subject && own.some((service) => stands(service, one.subject!) || stands(one.subject!, service)) && !here.includes(one));
  const covered = new Set(about.register.filter(({ isKnown: known }) => known).flatMap(({ value }) => numbersIn(value)));
  // A phone or a postcode is no claim about the offer.
  // Before the text is cut into sentences: "ul." would end one.
  const claims = [...new Set(page.blocks.flatMap((block) => sentencesOf(block.text.replace(NOT_A_FIGURE, " "))))].filter((one) => wordCount(one) > 2 && !/@|tel\.|(?:\+?\d{2} ?)?\d{3}[ -]\d{3}[ -]\d{3}|(?<!\d)\d{2}-\d{3}(?!\d)/i.test(one) || saysMoney(one));
  const uncovered = claims.filter((one) => numbersIn(one).some((number) => !covered.has(number)));
  const figures = claims.filter((one) => numbersIn(one).some((number) => !/^20[0-3]\d$/.test(number)));
  const amounts = amountsSaid(text);
  const offers = data.offers.map((offer): OfferSeen => {
    const found = heldAgainst(offer, prices);
    // An amount that stands in the text is not "only in the data", however it is written.
    if (found.state === "absent" && [offer.low, offer.high].some((one) => one !== null && amounts.has(String(one)))) return { said: offer.said, name: offer.name, state: "open", page: null };
    return { said: offer.said, name: offer.name, state: found.state, page: "page" in found ? { said: priceSaid(found.page), sentence: found.page.sentence } : null };
  });
  const years = sentences.filter((sentence) => !FOUNDED.test(sentence)).flatMap((sentence) => [...sentence.matchAll(YEAR)].map(([year]) => ({ year: Number(year), sentence: sentence.slice(0, 300) })));
  return {
    pricesRead: PRICES_READ,
    words: wordCount(text),
    cut: page.cut,
    language,
    title,
    description: head.description,
    h1: head.h1,
    skipped: skippedAt(page.blocks),
    main: page.main,
    faq: some(faq.map((one) => ({ ...one, answer: one.answer.slice(0, LONGEST) }))),
    faqEmpty: faq.filter(({ answer }) => !answer).map(({ question }) => question).slice(0, SHOWN),
    tables: page.tables,
    notLinks: some(page.notLinks), nameless: some(page.nameless), unlabelled: some(page.unlabelled),
    images: { all: page.images.all, withoutAlt: some(page.images.withoutAlt) },
    contacts: page.contacts.slice(0, SHOWN),
    files: some(page.files),
    emptyLinks: some(page.links.filter((one) => EMPTY.test(one.text)).map((one) => `${one.text}: ${one.address}`)),
    links: page.links,
    outOfSight: some(page.outOfSight.map((one) => one.slice(0, LONGEST)), 5),
    breadcrumbs: page.breadcrumbs,
    dates: [...(data.modified ? [data.modified] : []), ...page.dates].slice(0, SHOWN), authors: page.authors.slice(0, SHOWN),
    written: { author: BYLINE.test(text), date: DATED.test(text) },
    years: years.sort((a, b) => b.year - a.year).slice(0, SHOWN),
    marks: marksIn(page.blocks, language),
    praise: isKnown ? praiseIn(sentences, language).slice(0, SHOWN) : null,
    prices: { count: prices.length, first: prices[0] ? prices[0].sentence : null, said: sentences.find(saysMoney)?.slice(0, 300) ?? null },
    figures: figures.length,
    shape: [...new Set(claims.map((one) => createHash("sha256").update(one.replace(/(?<=\S )\p{Lu}[\p{L}-]*/gu, "").toLowerCase()).digest("base64url").slice(0, 8)))].slice(0, 200),
    data: { ...data, offers: data.offers.slice(0, SHOWN), faq: data.faq.slice(0, SHOWN) },
    offers: offers.slice(0, 100),
    ratingUnseen: !!data.rating && isUnseen(data.rating, text),
    faqUnseen: data.faq.filter((question) => !isThere(question)).slice(0, SHOWN),
    reviews: reviewsIn(text),
    elements: elementsOf(page, faq, prices, data.offers, title, head.description, about),
    titleHas: described(title) || null,
    descriptionHas: described(head.description) || null,
    facts: { here: here.map(({ id }) => id).slice(0, 200), missing: some(missing.map(({ id, type, value }) => ({ id, type, value: value.slice(0, LONGEST) }))) },
    unregistered: some(uncovered.map((one) => one.slice(0, LONGEST))),
  };
}

/** Whether the words stand where a section opens: after a heading, or as the first words of the page. An answer buried under other text is found late. */
export function opensSection(blocks: Block[], quote: string): boolean {
  const at = blocks.findIndex(({ text }) => stands(quote, text));
  if (at < 0) return false;
  // One block before it may be a lead. The rows of a table all belong to its heading.
  const before = blocks.slice(0, at).filter(({ kind }) => kind !== "row");
  const heading = before.findLastIndex(({ kind }) => kind === "heading" || kind === "question");
  return (blocks[at].kind === "row" || before.length - heading - 1 <= 1) && (sentencesOf(blocks[at].text).slice(0, 2).some((one) => stands(quote, one) || stands(one, quote)) || blocks[at].kind === "row");
}
/** A figure, or a plain yes or no at the start. */
export const holdsFact = (quote: string) => /\d/.test(quote) || /^(?:tak|nie|yes|no|ja|nein)(?!\p{L})/iu.test(evened(quote)) || /(?<=\S )\p{Lu}\p{L}+/u.test(quote);
