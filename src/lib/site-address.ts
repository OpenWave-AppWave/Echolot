export type SiteAddress = { host: string; basePath: string };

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
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.pathname.startsWith("//")) return null;
  const host = url.host.replace(/^www\.(?=[^.]+\.)/, "").replace(/\.(?=:|$)/, "");
  // A name with a dot whose last part is not a number: no localhost, no IP address.
  if (!/^(?:[a-z\d_-]+\.)+(?!\d+(?::|$))[a-z\d-]{2,}(?::\d+)?$/.test(host)) return null;
  return { host, basePath: url.pathname.replace(/\/+$/, "") };
}
