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
