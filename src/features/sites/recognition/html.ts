import { storable } from "@/lib/storable";
import { READING_PROBLEMS } from "./problems";

// What the app takes from the HTML of a page. Every pattern stops at the next tag, so a hostile page costs linear time.

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const unescaped = (text: string) => text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w{2,6}));/gi, (whole, decimal?: string, hex?: string, name?: string) => {
  if (name) return ENTITIES[name.toLowerCase()] ?? whole;
  const code = decimal ? Number(decimal) : parseInt(hex!, 16);
  return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : "";
});

export type Link = { url: URL; text: string };

/** The links of a page to its own website, without marks that do not make another page. */
export function linksOf(html: string, address: string): Link[] {
  const found = new Map<string, Link>();
  for (const [, marks, text] of html.matchAll(/<a(\s[^<>]{0,4000})>([^<]{0,300})/gi)) {
    const [, double, single, bare] = /\shref\s{0,9}=\s{0,9}(?:"([^"]{0,2000})"|'([^']{0,2000})'|([^\s"']{1,2000}))/i.exec(marks) ?? [];
    const url = URL.parse(unescaped(double ?? single ?? bare ?? "").trim(), address);
    if (!url || !/^https?:$/.test(url.protocol)) continue;
    url.hash = "";
    if (!found.has(url.href)) found.set(url.href, { url, text: unescaped(text).trim() });
  }
  return [...found.values()];
}

const between = function* (html: string, start: RegExp, end: string) {
  const lower = html.toLowerCase();
  for (let match = start.exec(html); match; match = start.exec(html)) {
    const stop = lower.indexOf(end, start.lastIndex);
    if (stop < 0) return;
    yield html.slice(start.lastIndex, stop);
    start.lastIndex = stop;
  }
};

/** Every object of the page's structured data, however deep. A block that cannot be read is left out. */
export function structuredData(html: string): Record<string, unknown>[] {
  const found: Record<string, unknown>[] = [];
  const walk = (value: unknown, depth: number) => {
    if (depth > 20 || found.length > 5000 || typeof value !== "object" || value === null) return;
    if (!Array.isArray(value)) found.push(value as Record<string, unknown>);
    for (const one of Object.values(value)) walk(one, depth + 1);
  };
  for (const text of between(html, /<script\b[^<>]{0,500}application\/ld\+json[^<>]{0,500}>/gi, "</script")) {
    try {
      walk(JSON.parse(text, storable), 0);
    } catch {}
  }
  return found;
}

/** The words between the tags, without scripts and styles. */
export function visibleText(html: string): string {
  const parts: string[] = [];
  let from = 0;
  const hidden = /<(script|style)\b/gi;
  for (let match = hidden.exec(html); match; match = hidden.exec(html)) {
    parts.push(html.slice(from, match.index));
    const end = html.indexOf(`</${match[1]}`, match.index);
    from = end < 0 ? html.length : end;
    hidden.lastIndex = from;
  }
  return unescaped([...parts, html.slice(from)].join(" ").replace(/<[^<>]{0,5000}>/g, " ")).replace(/\s+/g, " ").trim();
}

export const titleOf = (html: string) => unescaped(/<title\b[^<>]{0,500}>([^<]{0,1000})/i.exec(html)?.[1] ?? "").replace(/\s+/g, " ").trim().slice(0, 300) || null;
export const languageOf = (html: string) => /<html\b[^<>]{0,1000}?\slang\s*=\s*["']?([a-z]{2,3})\b/i.exec(html)?.[1].toLowerCase() ?? null;

const CHALLENGE = /just a moment|checking your browser|verify(?:ing)? (?:that )?you are (?:a )?human|enable javascript and cookies|attention required|cf-chl|(?:complete|solve|rozwiąż) (?:the |a )?captcha/i;

/** Why a reading may not be used, or null. A page that asks "are you human" is not the website, whatever it says. */
export function problemOf(status: number | null, text: string, words: number): (typeof READING_PROBLEMS)[number] | null {
  if (status !== null && [401, 403, 407, 429, 451].includes(status)) return "reader_refused";
  if (status !== null && status >= 200 && status < 300) return words < 80 && CHALLENGE.test(text) ? "reader_refused" : null;
  if (status === 404 || status === 410) return "page_not_found";
  if (CHALLENGE.test(text)) return "reader_refused";
  return "page_broken";
}

/** What the website is built with, from what its own page names. Null when no page was read. */
export function platformOf(html: string | null, technologies: string[]): "nextjs" | "wordpress" | "other" | null {
  const names = technologies.map((name) => name.toLowerCase());
  if (names.includes("wordpress") || /\/wp-(?:content|includes)\//.test(html ?? "")) return "wordpress";
  if (names.includes("next.js") || /\/_next\/|__NEXT_DATA__/.test(html ?? "")) return "nextjs";
  return html || names.length ? "other" : null;
}
