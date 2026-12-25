// Which property belongs to a site. Pure.

export type Address = { host: string; basePath: string };

const bare = (host: string) => host.toLowerCase().replace(/^www\./, "");
/** Google may write a name in its own letters, the app stores it as the network does. */
const ascii = (host: string) => URL.parse(`http://${host}`)?.hostname ?? host;

/** How well a Search Console property covers the site, the smaller the better; null when it does not. */
export function gscRank(property: string, { host, basePath }: Address): number | null {
  if (property.startsWith("sc-domain:")) {
    const domain = bare(ascii(property.slice("sc-domain:".length)));
    // A domain property holds every address under it. It is preferred, the nearest one first.
    return bare(host) === domain || bare(host).endsWith(`.${domain}`) ? -domain.length : null;
  }
  const url = URL.parse(property);
  // A prefix narrower than the site would hide a part of it.
  if (!url || !/^https?:$/.test(url.protocol) || bare(url.hostname) !== bare(host) || !`${basePath}/`.startsWith(url.pathname)) return null;
  return (url.protocol === "https:" ? 1000 : 2000) - url.pathname.length;
}

/** Whether one of the data streams of a GA4 property measures the site's host. */
export const measures = (addresses: string[], { host }: Address) => addresses.some((one) => bare(URL.parse(one)?.hostname ?? "") === bare(host));
