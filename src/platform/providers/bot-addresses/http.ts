import { Resolver } from "node:dns/promises";
import { z } from "zod";
import { isAddress } from "@/platform/net/net-guard";
import { exchange, TransportError } from "@/platform/providers/http";
import { testBotAddressesUrl } from "@/platform/start";

// The one place where the owners of bots are asked for the addresses their bots come from. Every list was opened on 2026-12-25;
// all of them have the same form.

const LISTS = {
  gptbot: "https://openai.com/gptbot.json",
  searchbot: "https://openai.com/searchbot.json",
  chatgpt_user: "https://openai.com/chatgpt-user.json",
  claude: "https://claude.com/crawling/bots.json",
  perplexitybot: "https://www.perplexity.ai/perplexitybot.json",
  perplexity_user: "https://www.perplexity.ai/perplexity-user.json",
  google: "https://developers.google.com/static/crawling/ipranges/common-crawlers.json",
  bing: "https://www.bing.com/toolbox/bingbot.json",
  apple: "https://search.developer.apple.com/applebot.json",
  duckduckbot: "https://duckduckgo.com/duckduckbot.json",
  duckassistbot: "https://duckduckgo.com/duckassistbot.json",
  commoncrawl: "https://index.commoncrawl.org/ccbot.json",
  mistral: "https://mistral.ai/mistralai-user-ips.json",
} as const;
export type ListName = keyof typeof LISTS;
export const LIST_NAMES = Object.keys(LISTS) as ListName[];

const MB = 1024 * 1024;
/** `least`: a network wider than any owner of a bot holds would let everybody pass. */
const network = (least: number, most: number) =>
  z.string().refine((text) => {
    const [address, prefix, more] = text.split("/");
    return more === undefined && isAddress(address) && address.includes(":") === (most === 128) && /^\d{1,3}$/.test(prefix ?? "") && Number(prefix) >= least && Number(prefix) <= most;
  });
const answer = z.object({
  creationTime: z.string().max(40).optional(),
  prefixes: z.array(z.union([z.object({ ipv4Prefix: network(8, 32) }), z.object({ ipv6Prefix: network(24, 128) })])).min(1).max(10_000),
});

export class BotAddressError extends Error {}

/** The networks of one list. A list that is not understood whole is refused, so that a real bot is not taken for a false one. */
export async function readList(name: ListName): Promise<{ ranges: string[]; publishedAt: Date | null }> {
  const test = testBotAddressesUrl();
  const got = await exchange(new URL(test ? `${test}/bot-addresses/${name}` : LISTS[name]), { timeoutMs: 20_000, limits: { received: MB, unpacked: 2 * MB } }).catch((error: unknown) => {
    throw error instanceof TransportError ? new BotAddressError(error.code) : error;
  });
  if (got.httpStatus !== 200) throw new BotAddressError(got.httpStatus >= 500 ? "provider_error" : "not_understood");
  const read = answer.safeParse(got.json);
  if (!read.success) throw new BotAddressError("not_understood");
  // Some write the time without its zone, which is UTC.
  const said = read.data.creationTime?.replace(/(\.\d{3})\d*/, "$1").replace(/(T[\d:.]+)$/, "$1Z");
  const at = new Date(said ?? "");
  return { ranges: read.data.prefixes.map((one) => ("ipv4Prefix" in one ? one.ipv4Prefix : one.ipv6Prefix)), publishedAt: Number.isNaN(at.getTime()) ? null : at };
}

/**
 * Whether an address carries a name under one of `domains` and that name leads back to it: the way Bing describes for its
 * robot. An answer that does not come within 2 s confirms nothing. The tests' fake has no names, so nobody is asked then.
 */
export async function hasName(address: string, domains: readonly string[], dns: Pick<Resolver, "reverse" | "resolve4" | "resolve6"> | null = testBotAddressesUrl() ? null : new Resolver({ timeout: 2000, tries: 1 })): Promise<boolean> {
  if (!dns) return false;
  try {
    const name = (await dns.reverse(address)).find((one) => domains.some((domain) => one.toLowerCase().replace(/\.$/, "").endsWith(`.${domain}`)));
    return !!name && (await (address.includes(":") ? dns.resolve6(name) : dns.resolve4(name))).includes(address);
  } catch {
    return false;
  }
}
