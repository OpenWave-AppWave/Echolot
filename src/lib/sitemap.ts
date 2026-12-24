/** Rows a sitemap may have by its own rules. */
export const SITEMAP_ROWS = 50_000;

/** The addresses of a sitemap, or of the sitemaps an index names. */
export function sitemapOf(xml: string): { index: boolean; addresses: string[]; /** It names the languages of its pages. */ hreflang: boolean } {
  const addresses: string[] = [];
  // `<image:loc>` is a picture on a page, not a page.
  for (const [, text] of xml.matchAll(/<(?:(?!image:|video:)\w{1,20}:)?loc>\s*(?:<!\[CDATA\[\s*)?([^<\]\s]{1,2048})/gi)) {
    if (addresses.length >= SITEMAP_ROWS) break;
    addresses.push(text.replaceAll("&amp;", "&").toWellFormed());
  }
  return { index: /<(?:\w{1,20}:)?sitemapindex\b/i.test(xml), addresses, hreflang: /\bhreflang\s*=/i.test(xml) };
}

export const sitemapsIn = (robots: string) => [...robots.matchAll(/^[ \t]*sitemap[ \t]*:[ \t]*(\S{1,2048})/gim)].map(([, address]) => address);
