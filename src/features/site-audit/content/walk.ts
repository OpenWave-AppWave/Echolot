import { marksOf, tagsIn } from "@/lib/tags";
import { unescaped } from "@/lib/html";
import { evened, wordCount } from "@/lib/text";

// What a reader without scripts finds on a page: its text in blocks, and the parts that a machine or a screen reader needs.
// A stranger wrote the page, so every list ends while it is collected.

type BlockKind = "heading" | "question" | "row" | "text";
export type Block = {
  kind: BlockKind;
  text: string;
  /** Of a heading, 1 to 6. */
  level?: number;
  /** Shown only after a click: `hidden` or `display: none`. */
  closed?: true;
};
export type PageContent = {
  blocks: Block[];
  /** The page says more than is kept. */
  cut: boolean;
  main: number;
  /** Things that react to a click and are no link and no button. */
  notLinks: string[];
  /** Links and buttons that a screen reader has no name for. */
  nameless: string[];
  unlabelled: string[];
  images: { all: number; withoutAlt: string[]; /** The alternative texts that say something. */ alts: string[] };
  /** `tel:` and `mailto:` as they stand in links. */
  contacts: string[];
  /** Links to documents: a price list as a file. */
  files: { address: string; text: string }[];
  /** Links by their words, inside the website or not. */
  links: { address: string; text: string }[];
  /** Text moved out of sight by a trick of style, not closed until a click. */
  outOfSight: string[];
  dates: string[];
  authors: string[];
  tables: number;
  /** A trail of links from the home page to this one. */
  breadcrumbs: boolean;
};

const LIMITS = { blocks: 3000, characters: 300_000, list: 100, text: 300 };
const BLOCK = new Set(["address", "article", "aside", "blockquote", "body", "caption", "dd", "details", "dialog", "div", "dl", "dt", "fieldset", "figcaption", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "legend", "li", "main", "nav", "ol", "option", "p", "pre", "section", "summary", "table", "tbody", "thead", "tr", "ul", "button"]);
/** Tags without an end. */
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const NO_FIELD = /^(?:hidden|submit|button|image|reset)$/i;
const CLOSED = /display\s*:\s*none|visibility\s*:\s*hidden/i;
const TRICK = /font-size\s*:\s*0(?![.\d])|text-indent\s*:\s*-\d{3,}|(?:left|top)\s*:\s*-\d{4,}/i;
const DOCUMENT = /\.(?:pdf|docx?|xlsx?|odt|ods|pptx?)(?:$|[?#])/i;

const short = (text: string) => evened(text).slice(0, LIMITS.text);

/** One element that hides what stands in it, until the end of the same element.
 * shortcut: an element whose end is left out ("<li>") hides the rest of the page; keep a stack when a real page shows it. */
type Cover = { name: string; depth: number };
const inside = (cover: Cover | null, name: string, closes: boolean): Cover | null => {
  if (!cover || cover.name !== name) return cover;
  const depth = cover.depth + (closes ? -1 : 1);
  return depth ? { name, depth } : null;
};

export function contentOf(html: string): PageContent {
  const found: PageContent = { blocks: [], cut: false, main: 0, notLinks: [], nameless: [], unlabelled: [], images: { all: 0, withoutAlt: [], alts: [] }, contacts: [], files: [], links: [], outOfSight: [], dates: [], authors: [], tables: 0, breadcrumbs: false };
  const add = <T>(list: T[], one: T) => void (list.length < LIMITS.list && list.push(one));
  let characters = 0;
  let line = "";
  let hasWords = false;
  /** A row or a block that never ends must not grow for ever: one past the limit is enough to know that it is cut. */
  const write = (more: string) => {
    if (line.length > LIMITS.characters) return void (found.cut = true);
    line += more;
    hasWords ||= /\S/.test(more);
  };
  /** What the running text belongs to: a heading, a question, a row of a table. */
  let kind = null as { kind: BlockKind; level?: number; until: string } | null;
  let [closed, trick, noscript, head] = [null, null, null, null] as (Cover | null)[];
  /** The link or button that is open, and the names its parts give it. */
  let named: { tag: string; name: string; address: string | null; shown: string } | null = null;
  let labelled = false;
  let label = 0;
  const [fors, fields] = [new Set<string>(), [] as { id: string; shown: string }[]];

  const end = () => {
    // As it was written: the typography is read from it too.
    const text = line.replace(/[ \t\r\n\f]+/g, " ").trim();
    line = "";
    hasWords = false;
    if (!text) return;
    // A label of a field or of a link is a few words.
    if (trick) return void (text.split(" ").length > 2 && add(found.outOfSight, text.slice(0, 1000)));
    if (found.blocks.length >= LIMITS.blocks || characters + text.length > LIMITS.characters) return void (found.cut = true);
    characters += text.length;
    found.blocks.push({ kind: kind?.kind ?? "text", text, ...(kind?.level && { level: kind.level }), ...(closed && { closed: true }) });
  };
  const endNamed = () => {
    if (!named) return;
    const name = short(named.name);
    if (!name && !closed) add(found.nameless, named.shown);
    if (named.address) {
      const { address } = named;
      if (/^(?:tel|mailto):/i.test(address)) add(found.contacts, address);
      else if (DOCUMENT.test(address)) add(found.files, { address, text: name });
      else add(found.links, { address, text: name });
    }
    named = null;
  };

  for (const { name, closes, marks, before } of tagsIn(html)) {
    const text = unescaped(before);
    if (!noscript && !head) {
      write(text);
      if (named) named.name += text;
    }
    noscript = inside(noscript, name, closes);
    head = inside(head, name, closes);
    const isRow = kind?.kind === "row";
    // The cells of a row are one sentence: "Plan Pro | 200 zł".
    if (isRow && (name === "td" || name === "th")) {
      if (!closes && hasWords) write(" | ");
    }
    else if (BLOCK.has(name) && !(isRow && name !== "tr" && name !== "table" && name !== "tbody" && name !== "thead")) end();
    else if (BLOCK.has(name) || name === "br") write(" ");
    if (closes) {
      if (kind?.until === name) {
        end();
        kind = null;
      }
      if (named?.tag === name) endNamed();
      if (name === "label" && label) label--;
      closed = inside(closed, name, true);
      trick = inside(trick, name, true);
      continue;
    }
    const of = marksOf(marks);
    const style = of.get("style") ?? "";
    if (!VOID.has(name)) {
      closed = inside(closed, name, false);
      trick = inside(trick, name, false);
      if (name === "noscript") noscript ??= { name, depth: 1 };
      if (name === "head") head ??= { name, depth: 1 };
      if (of.has("hidden") || CLOSED.test(style)) closed ??= { name, depth: 1 };
      // Text put aside for a screen reader is meant to be out of sight.
      if (TRICK.test(style) && !/sr-only|visually|screen-?reader|skip/i.test(of.get("class") ?? "")) trick ??= { name, depth: 1 };
    }
    if (noscript) continue;
    if (/^h[1-6]$/.test(name)) kind = { kind: "heading", level: Number(name[1]), until: name };
    else if (name === "summary" || name === "dt") kind = { kind: "question", until: name };
    else if (name === "button" && of.has("aria-expanded") && kind?.kind !== "heading") kind = { kind: "question", until: name };
    else if (name === "tr") kind = { kind: "row", until: name };
    if (name === "main" || of.get("role") === "main") found.main++;
    if (name === "table") found.tables++;
    if (name === "nav" && /breadcrumb|okruszk/i.test(`${of.get("aria-label")} ${of.get("class")} ${of.get("id")}`)) found.breadcrumbs = true;

    const given = of.get("aria-label") || of.get("title") || (of.get("aria-labelledby") ? "named elsewhere" : "");
    if (name === "a" || name === "button") {
      endNamed();
      const href = of.get("href");
      const goes = !!href && !/^(?:#$|javascript:)/i.test(href);
      const shown = `<${name}${of.get("class") ? ` class="${of.get("class")!.slice(0, 80)}"` : ""}${href ? ` href="${href.slice(0, 120)}"` : ""}>`;
      if (name === "a" && !goes && (of.has("onclick") || href) && of.get("role") !== "button") add(found.notLinks, shown);
      if (name === "button" || goes) named = { tag: name, name: given ? `${given} ` : "", address: goes ? href.slice(0, 2000) : null, shown };
    } else if (/^(?:div|span|li|p|td|tr|img)$/.test(name) && !of.has("tabindex") && (of.has("onclick") || of.get("role") === "button")) add(found.notLinks, `<${name}${of.get("class") ? ` class="${of.get("class")!.slice(0, 80)}"` : ""} ${of.has("onclick") ? "onclick" : 'role="button"'}>`);
    if (name === "img") {
      found.images.all++;
      const alt = of.get("alt");
      if (alt === undefined) add(found.images.withoutAlt, (of.get("src") ?? of.get("data-src") ?? "").slice(0, LIMITS.text));
      else if (wordCount(alt)) add(found.images.alts, short(alt));
      if (named && alt) named.name += ` ${alt}`;
    } else if (named && given) named.name += ` ${given}`;
    if (name === "label") {
      label++;
      if (of.get("for") && fors.size < 1000) fors.add(of.get("for")!);
    }
    labelled = label > 0 || !!given;
    if ((name === "input" && !NO_FIELD.test(of.get("type") ?? "")) || name === "select" || name === "textarea") {
      if (!labelled && !closed && fields.length < 1000) fields.push({ id: of.get("id") ?? "", shown: `<${name}${of.get("name") ? ` name="${of.get("name")!.slice(0, 80)}"` : ""}${of.get("placeholder") ? ` placeholder="${of.get("placeholder")!.slice(0, 80)}"` : ""}>` });
    }
    if (name === "time") add(found.dates, short(of.get("datetime") ?? ""));
    if (/(?:^|\s)author(?:$|\s)/i.test(`${of.get("rel")} ${of.get("itemprop")}`)) add(found.authors, short(given || "marked"));
    if (name === "meta") {
      const [key, content] = [of.get("name") ?? of.get("property") ?? "", of.get("content") ?? ""];
      if (/^author$/i.test(key) && content) add(found.authors, short(content));
      if (/^article:(?:published|modified)_time$/i.test(key) && content) add(found.dates, short(content));
    }
  }
  endNamed();
  end();
  found.unlabelled = fields.filter(({ id }) => !id || !fors.has(id)).slice(0, LIMITS.list).map(({ shown }) => shown);
  return found;
}

export type Faq = { question: string; /** Empty when the HTML has the question only. */ answer: string };
/** The questions a page asks and answers. One heading with a question mark ("Any questions?") is no FAQ yet. */
export function faqOf(blocks: Block[]): Faq[] {
  const found: Faq[] = [];
  let at = null as (Faq & { level: number }) | null;
  for (const { kind, text, level = 7 } of blocks) {
    const asks = (kind === "heading" || kind === "question") && /\?\s*$/.test(text);
    if (asks) {
      at = { question: text.slice(0, LIMITS.text), answer: "", level };
      found.push(at);
    }
    else if (kind === "heading" && at && level <= at.level) at = null;
    else if (at && at.answer.length < 3000) at.answer += `${at.answer && "\n"}${text}`;
  }
  return found.length > 1 ? found.map(({ question, answer }) => ({ question, answer })) : [];
}

/** What a page that skips from h2 to h4 leaves out: the text of the heading that came too deep. */
export const skippedAt = (blocks: Block[]) => blocks.filter(({ kind }) => kind === "heading").find(({ level }, i, all) => i > 0 && level! > all[i - 1].level! + 1)?.text ?? null;
