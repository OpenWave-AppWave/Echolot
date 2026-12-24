import type { PageKind } from "@/platform/db/schema";
import type { Link } from "./html";

/** Rows a sitemap may have by its own rules. */
export const SITEMAP_ROWS = 50_000;

/** The addresses of a sitemap, or of the sitemaps an index names. */
export function sitemapOf(xml: string): { index: boolean; addresses: string[] } {
  const addresses: string[] = [];
  for (const [, text] of xml.matchAll(/<(?:\w{1,20}:)?loc>\s*(?:<!\[CDATA\[\s*)?([^<\]\s]{1,2048})/gi)) {
    if (addresses.length >= SITEMAP_ROWS) break;
    addresses.push(text.replaceAll("&amp;", "&"));
  }
  return { index: /<(?:\w{1,20}:)?sitemapindex\b/i.test(xml), addresses };
}

export const sitemapsIn = (robots: string) => [...robots.matchAll(/^[ \t]*sitemap[ \t]*:[ \t]*(\S{1,2048})/gim)].map(([, address]) => address);

/** How pages are called, in the languages of the first markets. Checked against the address and the text of the link. */
const NAMES: [Exclude<PageKind, "home" | "other">, RegExp][] = [
  ["pricing", /\b(cennik|ceny|cena|pricing|prices?|price-list|preise|tarifs?|precios)\b/],
  ["about", /\b(o-nas|o-mnie|o-firmie|about|about-us|about-me|kim-jestesmy|zespol|team|uber-uns|a-propos)\b/],
  ["post", /\b(blog|case-stud(?:y|ies)|realizacj[ae]|projekty|portfolio|poradnik|artykuly?|aktualnosci|news|wpis)\b/],
  ["offer", /\b(oferta|uslug[ai]|services?|offers?|products?|produkty?|sklep|shop|kategoria|leistungen|solutions?|co-robimy)\b/],
];
/** Never studied: they say nothing about the offer. */
const SKIPPED = /\b(polityka|prywatnosci|privacy|cookies?|regulamin|rodo|gdpr|wp-admin|wp-json)\b|\/(terms[\w-]*|koszyk|cart|checkout|login|logowanie|konto|account|feed|tag|author|autor|kontakt|contact|page|strona)(?=\/|$)|\.(?!html?$|php$)\w{2,5}$/;
/** Longer ones do not fit the index of the database; a real menu has none. */
const MOST_ADDRESS = 2000;
const plain = (text: string) => text.toLowerCase().replaceAll("ł", "l").normalize("NFD").replace(/\p{M}/gu, "").replace(/[\s_]+/g, "-");
const decoded = (path: string) => {
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
};

/** What a page is, as far as its address and the text of its link say. */
export function kindOf(path: string, linkText = ""): Exclude<PageKind, "home"> {
  const [address, text] = [plain(decoded(path)), plain(linkText)];
  // The first part names the section: /oferta/cennik-stron is an offer, /cennik the price list.
  for (const said of [...address.split("/"), text]) for (const [kind, names] of NAMES) if (names.test(said)) return kind;
  return "other";
}

export type Route = { address: string; kind: PageKind };
/** How many of each kind are studied; the home page comes on top. */
const WANTED: [Exclude<PageKind, "home">, number][] = [["offer", 4], ["about", 1], ["pricing", 1], ["post", 1]];
const MOST = 8;
const FEWEST = 3;

/**
 * The 3 to 8 pages that are read closely, from the links of the home page and the sitemap. Links come first: what a menu
 * shows is what the firm thinks matters. Code alone chooses, so the same website gives the same pages.
 */
export function chooseRoutes({ home, basePath, links, sitemap }: { home: string; basePath: string; links: Link[]; sitemap: string[] }): Route[] {
  const origin = new URL(home);
  const bare = (host: string) => host.replace(/^www\./, "");
  const homePath = origin.pathname;
  const seen = new Set([plain(homePath).replace(/\/$/, ""), basePath.replace(/\/$/, "")]);
  const found: (Route & { depth: number; order: number })[] = [];
  const add = (url: URL | null, text: string) => {
    if (!url || !/^https?:$/.test(url.protocol) || bare(url.host) !== bare(origin.host) || url.search) return;
    const path = url.pathname;
    // "//other.example" would be read as another website.
    if (path.startsWith("//") || path.length > MOST_ADDRESS) return;
    if (basePath && path !== basePath && !path.startsWith(`${basePath}/`)) return;
    const key = plain(path).replace(/\/$/, "");
    if (seen.has(key) || SKIPPED.test(plain(decoded(path)))) return;
    seen.add(key);
    found.push({ address: path, kind: kindOf(path.slice(basePath.length), text), depth: key.slice(basePath.length).split("/").length, order: found.length });
  };
  for (const { url, text } of links) add(url, text);
  for (const address of sitemap) add(URL.parse(address), "");

  const chosen: Route[] = [{ address: homePath, kind: "home" }];
  for (const [kind, most] of WANTED) {
    const some = found.filter((route) => route.kind === kind);
    // One post itself, not the list of posts, when there is one.
    if (kind === "post") some.sort((a, b) => Number(b.depth > 2) - Number(a.depth > 2) || a.order - b.order);
    chosen.push(...some.slice(0, most).map(({ address }) => ({ address, kind })));
  }
  // A website that names its pages otherwise: the first ones of its menu.
  for (const route of found) if (chosen.length < FEWEST && route.kind === "other") chosen.push({ address: route.address, kind: "other" });
  return chosen.slice(0, MOST);
}
