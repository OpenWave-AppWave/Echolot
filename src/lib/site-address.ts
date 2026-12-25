export type SiteAddress = { host: string; basePath: string };

/** A longer one does not fit the index of the database; no real address of a page is. */
const LONGEST = 2000;

/**
 * The one form of a website's address: `www.`, the case of the host, a trailing slash, the scheme and its default port do not
 * make another site; a path does, and its case counts. Null for anything that is not a public name. It only parses.
 */
export function siteAddress(typed: string): SiteAddress | null {
  const text = typed.trim();
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.pathname.startsWith("//") || url.href.length > LONGEST) return null;
  const host = url.host.replace(/^www\.(?=[^.]+\.)/, "").replace(/\.(?=:|$)/, "");
  // A name with a dot whose last part is not a number: no localhost, no IP address.
  if (!/^(?:[a-z\d_-]+\.)+(?!\d+(?::|$))[a-z\d-]{2,}(?::\d+)?$/.test(host)) return null;
  return { host, basePath: url.pathname.replace(/(?<!\/)\/+$/, "") };
}

const bare = (host: string) => host.toLowerCase().replace(/^www\./, "");

/**
 * Whether an address prefix registered at a search engine holds the site, and how well: the smaller `rank` the better; null
 * when it does not. A prefix holds one protocol and host only, so a www or http variant is offered with `matches` false and
 * never proposed. `displayUrl`: where the website really answers.
 */
export function prefixFit(prefix: string, { host, basePath, displayUrl }: SiteAddress & { displayUrl: string }): { rank: number; matches: boolean } | null {
  const url = URL.parse(prefix);
  // A prefix narrower than the site would hide a part of it.
  if (!url || !/^https?:$/.test(url.protocol) || bare(url.hostname) !== bare(host) || !`${basePath}/`.startsWith(url.pathname)) return null;
  const home = new URL(displayUrl);
  const matches = url.protocol === home.protocol && url.host === home.host;
  return { rank: (matches ? 1000 : url.protocol === "https:" ? 2000 : 3000) - url.pathname.length, matches };
}
