import { createHash } from "node:crypto";
import { languageOf, structuredData, unescaped } from "@/lib/html";
import { siteAddress } from "@/lib/site-address";
import { marksOf, tagsIn } from "@/lib/tags";
import { evened, inFull, numbersIn, wordCount } from "@/lib/text";

// What the HTML of a page says to a machine. A stranger wrote it, so it is walked once from the first sign to the last.

/** What one `robots` tag or header asks for, and of whom: `robots` is everybody. */
export type Directives = { of: string; asks: string[] };
/** `googlebot: noindex, nofollow` or `noindex`; the header may stand several times and come as one line. */
export function directivesIn(header: string | string[] | undefined): Directives[] {
  const found: Directives[] = [];
  for (const line of [header ?? []].flat())
    for (const part of line.split(",")) {
      const [, of, asks] = /^\s*(?:([a-z][\w-]*)\s*:\s*(?!\s))?(.*)$/i.exec(part)!;
      // "max-snippet: 0" is a request with a value, not the name of a bot.
      const isValue = !!of && /^(?:max-snippet|max-image-preview|max-video-preview|unavailable_after)$/i.test(of);
      if ((of && !isValue) || !found.length) found.push({ of: of && !isValue ? of.toLowerCase() : "robots", asks: [] });
      const said = (isValue ? `${of}:${asks}` : asks).toLowerCase().replace(/\s+/g, "");
      if (said) found.at(-1)!.asks.push(said);
    }
  return found;
}

const AMOUNT = /(?:[$€£]\s?\d[\d .,]{0,14}|\d[\d .,]{0,14}\s?(?:zł|pln|eur|usd|gbp|chf|czk|kč|€|\$|£)(?![\p{L}\p{N}]))/giu;
/** The amounts of a text, each once and in one form. */
export const amountsIn = (text: string) => [...new Set([...inFull(evened(text)).matchAll(AMOUNT)].map(([found]) => `${numbersIn(found)[0]} ${found.replace(/[\d\s.,]/g, "").toLowerCase().replace("zł", "pln").replace("€", "eur").replace("$", "usd").replace("£", "gbp")}`))];

const MONTHS = "(?:stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|września|października|listopada|grudnia|january|february|march|april|may|june|july|august|september|october|november|december)";
const DAY = `(?:20\\d\\d-\\d\\d-\\d\\d|\\d{1,2}[./-]\\d{1,2}[./-]20\\d\\d|\\d{1,2} ${MONTHS} 20\\d\\d|${MONTHS} \\d{1,2},? 20\\d\\d)`;
/** A date with a word beside it that says when the page was written or changed. Any other date is part of what the page says. */
const DATED = new RegExp(`(?<!\\p{L})(?:(?:z?aktualiz|modyfik|zmodyfik|opublik|publikac)\\p{L}{0,12}|(?:last )?(?:updated|modified|published))[^\\d.!?]{0,30}?(${DAY})(?!\\d)`, "giu");
/** The day of a declared time: a page that gives the time of every visit changes it once a day. */
const dayOf = (value: unknown) => {
  const time = said(value);
  return time && (/^\d{4}-\d\d-\d\d/.exec(time)?.[0] ?? time);
};

type Head = { title: string | null; description: string | null; canonical: string | null };
export type PageFacts = {
  bytes: number;
  /** What `<html lang>` says. */
  language: string | null;
  /** The first of each, wherever it stands, and what stands in `<head>`. */
  title: string | null; description: string | null; canonical: string | null; head: Head;
  directives: Directives[];
  counts: { h1: number; h2: number; main: number; hreflang: number };
  headings: string[];
  types: string[];
  /** The `@id` of every organisation the structured data describes; one without an id counts as "". */
  firms: string[];
  /** Bytes before the main text begins; null when the page marks no main text and has no heading. */
  mainAt: number | null;
  words: number;
  /** Words under `data-nosnippet`. */
  hiddenWords: number;
  amounts: string[];
  /** Scripts, styles and images, as absolute addresses. */
  resources: string[];
  /** Canonical, Open Graph and the addresses of the structured data. */
  named: string[];
  tagManager: boolean;
  // Older readings have none of these: absent is "not read".
  /** The title for social media. */
  socialTitle?: string | null;
  /** What the structured data says of the firm. */
  entities?: Entity[];
  /** Its profiles elsewhere, as `sameAs` names them. */
  profiles?: string[];
  /** Where its links lead outside its own website. */
  outside?: string[];
  /** The day on which it says for machines that it was changed. */
  modified?: string | null;
  /** The dates it shows people beside such a word. */
  dates?: string[];
  /** Of the words people read without those dates. */
  textHash?: string;
};
export type Entity = { name: string | null; phone: string | null; address: string | null };
const RESOURCES = 200;
/** Of a list a stranger's page may make as long as it likes, and of one value in it. */
const VALUES = 100;
const LONGEST = 300;
/** No website names its files with more, and each is held against every rule of robots.txt. */
const LONGEST_ADDRESS = 500;
const HEADINGS = 100;
const ENTITIES = 20;

const said = (value: unknown) => (typeof value === "string" ? value.trim().slice(0, LONGEST).toWellFormed() || null : null);
/** An address as one line, whether it is a text or an object of schema.org. */
function lineOf(value: unknown): string | null {
  const one = [value].flat()[0];
  if (typeof one !== "object" || one === null) return said(one);
  const { streetAddress, postalCode, addressLocality } = one as Record<string, unknown>;
  return said([said(streetAddress), [said(postalCode), said(addressLocality)].filter(Boolean).join(" ")].filter(Boolean).join(", "));
}

export function pageFacts(html: string, address: string, bytes = Buffer.byteLength(html)): PageFacts {
  const head: Head = { title: null, description: null, canonical: null };
  const all: Head = { ...head };
  const start = [/<main\b/i, /<h1\b/i].map((one) => html.search(one)).find((at) => at >= 0) ?? -1;
  const facts: PageFacts = { bytes, language: languageOf(html), ...all, head, directives: [], counts: { h1: 0, h2: 0, main: 0, hreflang: 0 }, headings: [], types: [], firms: [], mainAt: start < 0 ? null : Buffer.byteLength(html.slice(0, start)), words: 0, hiddenWords: 0, amounts: [], resources: [], named: [], socialTitle: null, entities: [], profiles: [], outside: [], modified: null, tagManager: /googletagmanager\.com\/gtm\.js/i.test(html) };
  const [resources, named, outside] = [new Set<string>(), new Set<string>(), new Set<string>()];
  const home = siteAddress(address)?.host;
  /** Stops while it collects: a page of 10 MB may name a million files. */
  const add = (to: Set<string>, url: string | null) => void (url && url.length <= LONGEST_ADDRESS && to.size < RESOURCES && to.add(url));
  let inHead = true;
  /** The text of the title, or of the heading that is open. */
  let open: { name: string; text: string } | null = null;
  let hidden = null as { name: string; depth: number } | null;
  const texts: string[] = [];
  const say = (key: keyof Head, value: string | undefined) => {
    if (!value) return;
    all[key] ??= value.slice(0, 2000);
    if (inHead) head[key] ??= value.slice(0, 2000);
  };
  const absolute = (value: string | undefined) => (value ? (URL.parse(value, address)?.href ?? null) : null);
  for (const { name, closes, marks, before } of tagsIn(html)) {
    const text = unescaped(before);
    if (open) open.text += ` ${text}`;
    if (open?.name !== "title" && text.trim()) {
      texts.push(text);
      if (hidden) facts.hiddenWords += wordCount(text);
    }
    if (hidden?.name === name) hidden = { name, depth: hidden.depth + (closes ? -1 : 1) };
    if (hidden?.depth === 0) hidden = null;
    if (closes) {
      if (name === "head") inHead = false;
      if (open?.name === name) {
        const said = open.text.replace(/\s+/g, " ").trim();
        if (name === "title") say("title", said);
        else if (said && facts.headings.length < HEADINGS) facts.headings.push(said.slice(0, 300));
        open = null;
      }
      continue;
    }
    if (name === "body") inHead = false;
    if (name === "title" || /^h[1-3]$/.test(name)) open = { name, text: "" };
    if (name === "h1" || name === "h2" || name === "main") facts.counts[name]++;
    if (!marks.trim()) continue;
    const of = marksOf(marks);
    if (!hidden && of.has("data-nosnippet") && /^(?:span|div|section)$/.test(name)) hidden = { name, depth: 1 };
    if (name === "meta") {
      const [key, content] = [(of.get("name") ?? of.get("property") ?? "").toLowerCase(), of.get("content")];
      if (key === "description") say("description", content);
      else if (facts.directives.length < VALUES && (key === "robots" || /^[a-z-]*bot[a-z-]*$/.test(key))) facts.directives.push({ of: key.slice(0, LONGEST), asks: (content ?? "").slice(0, LONGEST).toLowerCase().split(",").map((one) => one.replace(/\s+/g, "")).filter(Boolean) });
      else if (key === "og:title") facts.socialTitle ??= said(content);
      else if (key === "article:modified_time") facts.modified ??= dayOf(content);
      else if (key === "og:url" || key === "og:image") add(named, absolute(content));
    }
    if (name === "link") {
      const [kinds, href] = [(of.get("rel") ?? "").toLowerCase().split(/\s+/), absolute(of.get("href"))];
      if (kinds.includes("canonical") && href) {
        say("canonical", href);
        add(named, href);
      }
      if (kinds.includes("alternate") && of.get("hreflang")) facts.counts.hreflang++;
      if (kinds.includes("stylesheet")) add(resources, href);
    }
    if (name === "a") {
      const to = /^(?:https?:)?\/\//i.test(of.get("href") ?? "") ? absolute(of.get("href")) : null;
      if (to && siteAddress(to)?.host !== home) add(outside, to);
    }
    if (name === "script" || name === "img") add(resources, absolute(of.get("src")));
  }
  const [found, firms, profiles] = [new Set<string>(), new Set<string>(), new Set<string>()];
  for (const one of structuredData(html)) {
    facts.modified ??= dayOf(one.dateModified);
    const types = [one["@type"]].flat().filter((type) => typeof type === "string").slice(0, VALUES).map((type) => type.slice(0, LONGEST));
    for (const type of types) if (found.size < VALUES) found.add(type);
    if (types.some((type) => /(?:Organization|LocalBusiness)$/.test(type)) && (one.name || one["@id"]) && firms.size < VALUES) firms.add(typeof one["@id"] === "string" ? one["@id"].slice(0, LONGEST) : "");
    // A shop, a doctor or a restaurant is a firm too, whatever its type is called: it has a phone or an address of its own.
    const [phone, address] = [said([one.telephone].flat()[0]), lineOf(one.address)];
    const isFirm = types.some((type) => /(?:Organization|LocalBusiness)$/.test(type)) || (!!one.name && !!(phone || address) && !types.some((type) => /(?:Person|Place|Event|ContactPoint)$/.test(type)));
    if (isFirm && (one.name || phone || address) && facts.entities!.length < ENTITIES) facts.entities!.push({ name: said(one.name), phone, address });
    if (isFirm || types.includes("Person")) for (const url of [one.sameAs].flat().slice(0, VALUES)) if (typeof url === "string") add(profiles, URL.parse(url)?.href ?? null);
    if (typeof one.url === "string") add(named, absolute(one.url));
    // An address of a test host hides in any field: "@id", "logo", "image". Profiles and clients elsewhere are no address of this website.
    for (const value of Object.entries(one).flatMap(([key, said]) => (key === "sameAs" ? [] : Array.isArray(said) ? said.slice(0, VALUES) : [said]))) if (typeof value === "string" && /^https?:\/\//i.test(value)) add(named, value);
  }
  const whole = texts.join(" ");
  const plain = evened(whole);
  const dates = [...plain.matchAll(DATED)].map(([, day]) => day).slice(0, VALUES);
  const textHash = createHash("sha256").update(plain.replace(DATED, "")).digest("base64url").slice(0, 22);
  return { ...facts, ...all, types: [...found].sort(), firms: [...firms], resources: [...resources], named: [...named], profiles: [...profiles], outside: [...outside], dates, textHash, words: wordCount(whole), amounts: amountsIn(whole).sort().slice(0, 100) };
}
