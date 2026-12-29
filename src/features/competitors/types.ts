import type { Fraction } from "@/lib/comparison";
import type { AcrossChanges, Change } from "@/platform/db/rivals";

// What is known of the confirmed competitors, what of it changed, and what the page shows. Null is always "not known", never "none".

export type Firm = { id: string; name: string; host: string | null; /** Its other websites. */ alsoHosts: string[]; listingId: string | null; since: Date };
export const hostsOf = ({ host, alsoHosts }: Pick<Firm, "host" | "alsoHosts">) => [...(host ? [host] : []), ...alsoHosts];
/** Whether a website is one of these, or a part of one. */
export const isOf = (host: string, hosts: string[]) => hosts.some((one) => host === one || host.endsWith(`.${one}`));

/** What the HTML of a page says. The same code reads both sides of a comparison and our own pages. */
export type Said = { title: string | null; headings: string[]; amounts: string[]; types: string[] };
export type Page = Said & { url: string; terms: string[] };
/** `isWhole` false: at least so many. */
export type Counted = { count: number; isWhole: boolean; at: Date };
export type Post = { at: string | null; url: string | null; text: string | null };
export type Article = { at: string; url: string; host: string; title: string; text: string | null };
/** What one measurement read of a firm. A part that is null was not read, or could not be. */
export type Reading = {
  /** `refused`: its robots.txt keeps the app out. `silent`: it did not answer. `none`: the firm has no website, or nobody looked. */
  site: "read" | "refused" | "silent" | "none";
  /** The addresses its sitemap names. */
  addresses: { list: string[]; isWhole: boolean } | null;
  /** Only those that could be read: no error, no challenge, no page that a script fills in. */
  pages: Page[];
  listing: { id: string | null; reviews: number | null; rating: number | null; at: Date } | null;
  /** Advertisements shown in the last 30 days, and when the first one was shown. */
  ads: (Counted & { first: string | null }) | null;
  /** Domains with a clean link: all of them, and those of about the last five weeks. */
  clean: (Counted & { /** Null: older readings kept only the number. */ hosts: string[] | null }) | null;
  fresh: Counted | null;
  posts: { list: Post[]; at: Date } | null;
  news: { list: Article[]; at: Date } | null;
  /** Its pages that the provider has seen in Google, never all of them. Read only when there is no sitemap. */
  seen: string[] | null;
  /** The parts that this account has not bought, or that could not be read, each with its reason. */
  problems: Record<string, string>;
};

/** A change before anybody said what follows from it. `page`: what a question is held against; it is not stored. */
export type Found = Omit<Change, "consequence" | "topicId"> & { page?: Pick<Page, "title" | "headings"> };

/** A question of customers of the working list, with the phrases that belong to it. `state`: whether our website answers it, by the newest reading. */
export type Topic = { id: string; question: string; phrases: string[]; service: string | null; state: "yes" | "partly" | "no" | null; /** The page of ours that holds the answer. */ pageId: string | null };
export type Have = AcrossChanges["have"];

/** Buying answers that recommend each firm; `id` null is ours. The feature of the answers counts them. */
export type AiByFirm = { zero: { at: Date }; newest: { at: Date }; firms: { id: string | null; now: Fraction; since: { then: Fraction; now: Fraction } | null }[] };
/** One measurement, for a proposal to swap. `others`: firms outside the list; `host` null: known by its name only. */
export type AiRun = { at: Date; firms: { id: string; hits: number }[]; others: { name: string; host: string | null; hits: number }[]; of: number };

/** Why a figure is not there. */
export const NO_DATA = ["not_measured", "few_days", "no_access", "no_listing", "no_website", "not_read"] as const;
export type NoData = (typeof NO_DATA)[number];
export type Cell<T> = {
  now: { value: T; at: Date } | null;
  why: NoData | null;
  /** The same two things then and now, over what both times hold; they may differ from `now`. Null: nothing to compare. */
  since: { then: T; now: T; at: Date } | null;
};
export type Domains = { count: number; isWhole: boolean };
export type Reviews = { count: number; rating: number | null };
export type TableRow = {
  /** Null: our firm. */
  id: string | null;
  name: string;
  host: string | null;
  recommended: Cell<Fraction>;
  /** Null for our firm: every other row is held against it. */
  above: Cell<Fraction> | null;
  reviews: Cell<Reviews>;
  domains: Cell<Domains>;
};
/** A followed phrase with a value, and the firms that stand above us on it. */
export type PhraseRow = { phrase: string; above: string[] };

/** One proposal at a time. `swap`: in place of `instead`. `add`: there is a free place. `address`: only its name is known, so a member gives its website first. */
export type SwapProposal = {
  key: string;
  kind: "swap" | "add" | "address";
  from: "google" | "answers";
  name: string;
  host: string | null;
  instead: { id: string; name: string } | null;
  /** Phrases or buying answers of the newest reading. `listed`: of the firm it would replace; null without one. */
  theirs: Fraction;
  /** The firm on the list with the least. */
  listed: (Fraction & { name: string }) | null;
  /** The earlier measurement that says the same. Null: it is said by the last four weeks. */
  before: Date | null;
};
