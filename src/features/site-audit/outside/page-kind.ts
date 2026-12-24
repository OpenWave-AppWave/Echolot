import { kindOf } from "@/lib/routes";
import type { SourceType } from "@/platform/db/answer-kinds";

/** What stands behind one result of a search. */
export const RESULT_KINDS = ["offer", "pricing", "article", "list", "marketplace", "reviews", "forum", "social"] as const;
export type ResultKind = (typeof RESULT_KINDS)[number];
export type HostType = { type: SourceType | null; typedBy: "rule" | "model" | "member" };

const isOf = (host: string, names: string[]) => names.some((name) => host === name || host.endsWith(`.${name}`));
const MARKETPLACES = ["allegro.pl", "olx.pl", "ceneo.pl", "etsy.com", "empik.com"];
const MARKETPLACE = /(?:^|\.)(?:amazon|ebay)\.[a-z.]{2,6}$/;
const SOCIAL = ["youtube.com", "youtu.be", "vimeo.com", "tiktok.com", "linkedin.com", "facebook.com", "instagram.com", "x.com", "twitter.com", "pinterest.com", "threads.net"];
export const isSocial = (host: string) => isOf(host, SOCIAL);
const BY_HOST: Record<SourceType, ResultKind> = { listing: "list", directory: "list", ranking: "list", reviews: "reviews", forum: "forum", portfolio: "social", guide: "article", price_page: "pricing", competitor: "offer" };
/** Hosts of these are what they are on every page. */
const WHOLE: SourceType[] = ["listing", "directory", "reviews", "forum", "portfolio"];
/** Several firms or products side by side. "Najlepszy serwis" is what a firm says of itself, so one alone is not enough. */
const LIST = /\branking|\btop[ -]?\d+|\bnajlepsz(?:e|ych)\b|\b\d+ best\b|\bbest \d+|\bzestawienie\b|\bporównanie\b|\bcomparison\b|\bvergleich\b|\bdie besten\b/i;

/** The kind of a page in the results; null when neither the address, the title nor its host tells. A person's word about the host comes first. */
export function pageKind({ url, host, title }: { url: string; host: string; title: string | null }, known: HostType | null): ResultKind | null {
  if (known?.typedBy === "member" && known.type) return BY_HOST[known.type];
  if (isSocial(host)) return "social";
  if (isOf(host, MARKETPLACES) || MARKETPLACE.test(host)) return "marketplace";
  if (known?.type && WHOLE.includes(known.type)) return BY_HOST[known.type];
  const path = URL.parse(url)?.pathname ?? "/";
  if (LIST.test(title ?? "") || /\branking/i.test(path)) return "list";
  const said = kindOf(path);
  if (said === "pricing" || said === "offer") return said;
  if (said === "post") return "article";
  return known?.type ? BY_HOST[known.type] : null;
}
