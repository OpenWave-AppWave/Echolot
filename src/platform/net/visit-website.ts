import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { siteAddress } from "@/lib/site-address";
import { sitemapOf, sitemapsIn } from "@/lib/sitemap";
import type { StepContext } from "@/platform/runs/steps";
import { readWebsite, type WebsiteAnswer, WebsiteError } from "./read-website";
import { takeTurn } from "./turn";

const pack = promisify(gzip);

export type OwnReading = { answer: WebsiteAnswer; error?: undefined } | { answer?: undefined; error: WebsiteError };

type How = { maxBytes?: number; userAgent?: string; accept?: string; mayFollow?: (address: string) => boolean };
/** Our own visit. A website that does not answer is a result too. */
export const visit = (address: string, { signal }: Pick<StepContext, "signal">, how: How = {}): Promise<OwnReading> =>
  readWebsite(address, { signal, turn: takeTurn, ...how }).then((answer) => ({ answer }), (error: unknown) => {
    if (error instanceof WebsiteError) return { error };
    throw error;
  });

const MB = 1024 * 1024;
/** For all sitemaps of one website together: 50 000 addresses are about 8 MB. */
export const SITEMAP_BYTES = 20 * MB;
/** Sitemaps read from an index: a big website has hundreds. */
const CHILD_SITEMAPS = 5;

/**
 * The addresses of the website's own sitemap, the one robots.txt names or the usual one. `keep` gets every file as it is
 * read, and `mayRead` says no to an address that robots.txt closes. `partly`: there is more than was read, so what is missing here may stand there.
 */
export async function readSitemap(robots: OwnReading, { start, host }: { start: string; host: string }, context: Pick<StepContext, "signal">, keep: (address: string, got: OwnReading) => Promise<void>, mayRead?: (address: string) => boolean) {
  const isOwn = (address: string) => siteAddress(address)?.host === host;
  const named = (robots.answer?.status === 200 ? sitemapsIn(robots.answer.text) : []).filter(isOwn);
  const first = named[0] ?? new URL("/sitemap.xml", start).href;
  let left = SITEMAP_BYTES;
  let partly = named.length > 1;
  const read = async (address: string) => {
    if (mayRead && !mayRead(address)) {
      partly = true;
      return { index: false, addresses: [], hreflang: false };
    }
    const got = await visit(address, context, { maxBytes: Math.max(left, 1), mayFollow: mayRead });
    left -= Buffer.byteLength(got.answer?.text ?? "");
    await keep(address, got);
    if (got.answer?.status !== 200) partly = true;
    return got.answer?.status === 200 ? sitemapOf(got.answer.text) : { index: false, addresses: [], hreflang: false };
  };
  const main = await read(first);
  if (!main.index) return { first, partly, addresses: main.addresses, hreflang: main.hreflang };
  // In one spelling and once: an index may name a file twice.
  const whole = main.addresses.filter(isOwn).map((address) => URL.parse(address)?.href);
  const children = [...new Set(whole)].filter((address) => address !== undefined).filter((address) => address !== first);
  // An address without "https://" is none by the rules of sitemaps, so that file stays unread.
  partly ||= children.length > CHILD_SITEMAPS || whole.includes(undefined);
  const addresses: string[] = [];
  let { hreflang } = main;
  for (const address of children.slice(0, CHILD_SITEMAPS)) {
    const child = await read(address);
    hreflang ||= child.hreflang;
    for (const row of child.addresses) addresses.push(row);
  }
  return { first, partly, addresses, hreflang };
}

/** Everything a visit got, ready to be stored, so that whatever was concluded can be computed again. A cookie is a secret of the website. */
export async function packedAnswer({ asked, hops, address, status, headers, text }: WebsiteAnswer): Promise<{ body: Buffer; bytes: number }> {
  const kept = { ...headers };
  delete kept["set-cookie"];
  const body = Buffer.from(JSON.stringify({ asked, hops, address, status, headers: kept, text }));
  return { body: await pack(body), bytes: body.length };
}
