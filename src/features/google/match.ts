import { prefixFit } from "@/lib/site-address";

// Which property belongs to a site. Pure.

/** `displayUrl`: where the website really answers, with its protocol and with or without www. */
export type Address = { host: string; basePath: string; displayUrl: string };

const bare = (host: string) => host.toLowerCase().replace(/^www\./, "");
/** Google may write a name in its own letters, the app stores it as the network does. */
const ascii = (host: string) => URL.parse(`http://${host}`)?.hostname ?? host;

/**
 * Whether a Search Console property is one of the site's, and how well: the smaller `rank` the better; null when it is not.
 */
export function gscFit(property: string, address: Address): { rank: number; matches: boolean } | null {
  if (property.startsWith("sc-domain:")) {
    const domain = bare(ascii(property.slice("sc-domain:".length)));
    const host = bare(address.host);
    // A domain property holds every address under it. It is preferred, the nearest one first.
    return host === domain || host.endsWith(`.${domain}`) ? { rank: -domain.length, matches: true } : null;
  }
  return prefixFit(property, address);
}

/** Whether one of the data streams of a GA4 property measures the site's host. */
export const measures = (addresses: string[], { host }: Address) => addresses.some((one) => bare(URL.parse(one)?.hostname ?? "") === bare(host));
