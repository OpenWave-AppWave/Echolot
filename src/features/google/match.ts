// Which property belongs to a site. Pure.

/** `displayUrl`: where the website really answers, with its protocol and with or without www. */
export type Address = { host: string; basePath: string; displayUrl: string };

const bare = (host: string) => host.toLowerCase().replace(/^www\./, "");
/** Google may write a name in its own letters, the app stores it as the network does. */
const ascii = (host: string) => URL.parse(`http://${host}`)?.hostname ?? host;

/**
 * Whether a Search Console property is one of the site's, and how well: the smaller `rank` the better; null when it is not.
 * A prefix property holds one protocol and host only, so a www or http variant is offered with `matches` false and never
 * proposed.
 */
export function gscFit(property: string, { host, basePath, displayUrl }: Address): { rank: number; matches: boolean } | null {
  if (property.startsWith("sc-domain:")) {
    const domain = bare(ascii(property.slice("sc-domain:".length)));
    // A domain property holds every address under it. It is preferred, the nearest one first.
    return bare(host) === domain || bare(host).endsWith(`.${domain}`) ? { rank: -domain.length, matches: true } : null;
  }
  const url = URL.parse(property);
  // A prefix narrower than the site would hide a part of it.
  if (!url || !/^https?:$/.test(url.protocol) || bare(url.hostname) !== bare(host) || !`${basePath}/`.startsWith(url.pathname)) return null;
  const home = new URL(displayUrl);
  const matches = url.protocol === home.protocol && url.host === home.host;
  return { rank: (matches ? 1000 : url.protocol === "https:" ? 2000 : 3000) - url.pathname.length, matches };
}

/** Whether one of the data streams of a GA4 property measures the site's host. */
export const measures = (addresses: string[], { host }: Address) => addresses.some((one) => bare(URL.parse(one)?.hostname ?? "") === bare(host));
