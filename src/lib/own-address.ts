import { siteAddress } from "./site-address";

/** The addresses under which the firm's website is known: today's and the one that was typed, when it led to another. */
export type Own = { host: string; basePath: string }[];

export const ownOf = ({ host, basePath, typedAddress }: { host: string; basePath: string; typedAddress: string | null }): Own => {
  const typed = typedAddress ? siteAddress(typedAddress) : null;
  return [{ host, basePath }, ...(typed ? [typed] : [])];
};

const TRACKING = /^(?:utm_\w+|gclid|gbraid|wbraid|fbclid|msclkid|srsltid|_gl|mc_[ce]id)$/i;
/** One form of an address of a page, without what only says where a visit came from. */
export function pageOf(url: string): string | null {
  // One without "https://" is a name that somebody typed, and no address of a page.
  const [address, parsed] = [siteAddress(url), URL.parse(url)];
  if (!address || !parsed) return null;
  // In one pass and apart from the address, which would be written again at every change: a stranger's link may hold hundreds.
  const searchParams = new URLSearchParams([...parsed.searchParams].filter(([name]) => !TRACKING.test(name)));
  searchParams.sort();
  return `${address.host}${address.basePath}${searchParams.size ? `?${searchParams}` : ""}`;
}

/** The same for an address as the app keeps it: a path of the website, or a whole address. */
export const pageKey = (address: string, host: string) => pageOf(URL.parse(address, `https://${host}/`)?.href ?? "");

/** Whether an address lies on the firm's website, on a subdomain of it too. */
export function isOwn(url: string, own: Own): boolean {
  const address = siteAddress(url);
  return !!address && own.some(({ host, basePath }) => (address.host === host || address.host.endsWith(`.${host}`)) && (!basePath || address.basePath === basePath || address.basePath.startsWith(`${basePath}/`)));
}
