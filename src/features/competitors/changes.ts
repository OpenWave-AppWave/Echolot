import { addDays } from "@/lib/days";
import { pageOf } from "@/lib/own-address";
import { names, serviceOf } from "@/lib/phrases";
import { isSameTitle, stands } from "@/lib/text";
import type { ComparedPart } from "@/platform/db/rivals";
import type { TopHosts } from "@/platform/db/schema";
import { type Article, type Counted, type Firm, type Found, hostsOf, isOf, type Page, type Reading } from "./types";

// What changed between two readings of a firm. Both sides are read by the same code, and what one of them does not know is never a change.

/** A website was rebuilt when at least so many addresses are new and more than half of both lists changed. */
const REBUILT = 5;
/** shortcut: so many new and gone addresses of one firm are named, enough for one month of anybody who writes; say the rest as a number when a firm goes over it. */
const NAMED = 50;
/** Characters of what a stranger wrote that one change keeps. */
const LONGEST = 2000;
const joined = (values: string[]) => values.join(" · ").slice(0, LONGEST) || null;
/** A cut list says "at least". */
const counted = ({ count, isWhole }: Pick<Counted, "count" | "isWhole">) => (isWhole ? count : `≥ ${count}`);

/** What of a firm can be held against the reading before. Without it "nothing changed" would only mean that nobody could look. */
export function comparedParts(then: Reading, now: Reading): ComparedPart[] {
  const earlier = new Set(then.pages.map(({ url }) => pageOf(url)));
  const known: Record<ComparedPart, boolean> = {
    site: !!(then.addresses?.isWhole && now.addresses?.isWhole) || now.pages.some(({ url }) => earlier.has(pageOf(url))),
    listing: !!then.listing?.id && then.listing.id === now.listing?.id, ads: !!then.ads && !!now.ads, links: !!now.fresh || (!!then.clean && !!now.clean), posts: !!now.posts, news: !!now.news,
  };
  return (Object.keys(known) as ComparedPart[]).filter((part) => known[part]);
}

/** Of the website: its addresses, then the pages that both readings could read. */
export function onWebsite(firmId: string, then: Reading, now: Reading): Found[] {
  const change = (more: Omit<Found, "firmIds" | "at">): Found => ({ firmIds: [firmId], at: null, ...more });
  const found: Found[] = [];
  const read = new Map(now.pages.map((one) => [pageOf(one.url), one]));
  if (then.addresses?.isWhole && now.addresses?.isWhole) {
    const byPage = (list: string[]) => new Map(list.map((url) => [pageOf(url), url]));
    const [before, after] = [byPage(then.addresses.list), byPage(now.addresses.list)];
    const missing = (from: Map<string | null, string>, other: Map<string | null, string>) => [...from].filter(([page]) => page && !other.has(page));
    const [fresh, gone] = [missing(after, before), missing(before, after)];
    // Everything has another address now, so nothing can be told about single pages.
    if (fresh.length >= REBUILT && fresh.length * 2 > after.size && gone.length * 2 > before.size) return [change({ kind: "rebuilt", url: null, before: before.size, after: after.size })];
    // Those that were read come first: only of them it is known what they are about.
    // A sitemap may name a page that was there before, or leave out one that is there still: what was read says more.
    const [had, has] = [then, now].map(({ pages }) => new Set(pages.map((one) => pageOf(one.url))));
    for (const [page, url] of fresh.filter(([one]) => !had.has(one)).toSorted(([a], [b]) => Number(read.has(b)) - Number(read.has(a))).slice(0, NAMED)) found.push(change({ kind: "new_page", url, before: null, after: read.get(page)?.title ?? null, page: read.get(page) }));
    for (const [, url] of gone.filter(([one]) => !has.has(one)).slice(0, NAMED)) found.push(change({ kind: "gone_page", url, before: null, after: null }));
  }
  const earlier = new Map(then.pages.map((one) => [pageOf(one.url), one]));
  for (const page of now.pages) {
    const old = earlier.get(pageOf(page.url));
    if (old) found.push(...onPage(old, page).map((one) => change({ ...one, url: page.url, page })));
  }
  return found;
}

const asked = ({ headings }: Page) => headings.filter((one) => one.trim().endsWith("?"));
function onPage(then: Page, now: Page): Pick<Found, "kind" | "before" | "after">[] {
  const found: Pick<Found, "kind" | "before" | "after">[] = [];
  if (then.title && now.title && !isSameTitle(then.title, now.title)) found.push({ kind: "title", before: then.title, after: now.title });
  const lists = [["headings", asked(then), asked(now)], ["price", then.amounts, now.amounts], ["term", then.terms, now.terms], ["structured", then.types, now.types]] as const;
  for (const [kind, before, after] of lists) {
    const [gone, fresh] = [before.filter((one) => !after.includes(one)), after.filter((one) => !before.includes(one))];
    // Of long lists only what differs is worth reading.
    if (gone.length || fresh.length) found.push({ kind, before: joined(kind === "headings" || kind === "structured" ? gone : before), after: joined(kind === "headings" || kind === "structured" ? fresh : after) });
  }
  return found;
}

/** `days`: readings of the followed phrases with who paid to stand in them. */
export type PaidDay = { followedId: string; day: string; top: TopHosts | null };
/** What a firm does to be found: advertisements, posts and links. `from`, `to`: the days of the two readings. */
export function promoted(firm: Firm, then: Reading, now: Reading, paid: PaidDay[], { from, to }: { from: string; to: string }): Found[] {
  const change = (more: Omit<Found, "firmIds" | "before"> & { before?: Found["before"] }): Found => ({ firmIds: [firm.id], before: null, ...more });
  const found: Found[] = [];
  if (then.ads && now.ads && then.ads.count === 0 && then.ads.isWhole && now.ads.count > 0) found.push(change({ kind: "ads_new", at: now.ads.first && now.ads.first > from ? now.ads.first : null, url: null, before: 0, after: counted(now.ads) }));
  const daysIn = (after: string, until: string) => paid.flatMap(({ followedId, day, top }) => (day > after && day <= until && top && !("unread" in top) ? [{ followedId, isPaid: top.paid.some((one) => isOf(one, hostsOf(firm))) }] : []));
  const [before, after] = [daysIn(addDays(from, -28), from), daysIn(from, to)];
  // Only phrases that were read both times: one that is followed since last week was not free of ads before.
  const both = new Set(before.map(({ followedId }) => followedId)).intersection(new Set(after.map(({ followedId }) => followedId)));
  const [paidThen, paidNow] = [before, after].map((days) => new Set(days.filter(({ followedId, isPaid }) => isPaid && both.has(followedId)).map(({ followedId }) => followedId)));
  if ([...paidNow].some((id) => !paidThen.has(id))) found.push(change({ kind: "ads_on_phrases", at: null, url: null, before: paidThen.size, after: paidNow.size, of: both.size }));
  for (const { at, url, text } of now.posts?.list ?? []) if (at && at.slice(0, 10) > from) found.push(change({ kind: "post", at, url, after: text }));
  const [linked, links] = [then.clean, now.clean];
  // Against the whole earlier list where there is one; else those that the provider first saw in about the last five weeks.
  const added = linked?.isWhole && linked.hosts && links?.hosts ? { count: links.hosts.filter((one) => !linked.hosts!.includes(one)).length, isWhole: links.isWhole } : now.fresh;
  if (added?.count) found.push(change({ kind: "domains", at: null, url: null, after: counted(added) }));
  const [had, has] = [then.listing, now.listing];
  // Another listing has another count, which nobody added.
  if (had?.id && had.id === has?.id && had.reviews !== null && has.reviews !== null && had.reviews !== has.reviews) found.push(change({ kind: "reviews", at: null, url: null, before: had.reviews, after: has.reviews }));
  return found;
}

export type About = { city: string | null; services: string[]; /** Websites of the firms and ours: what they write about themselves is no press. */ hosts: string[]; /** Names and websites that are not to be taken for ours. */ lookalikes: string[] };
/** Whether an article is about the firm. A name of one word is a common word until its city, a service or its website stands beside it. */
export function isAbout(firm: Firm, { title, text, host }: Article, { city, services, hosts, lookalikes }: About): boolean {
  if (isOf(host, hosts) || lookalikes.some((one) => isOf(host, [one]) || stands(one, `${title}\n${text ?? ""}`))) return false;
  const said = `${title}. ${text ?? ""}`;
  if (!names(said, [firm.name])) return false;
  return /[\p{L}\p{N}][^\p{L}\p{N}]+[\p{L}\p{N}]/u.test(firm.name) || (!!city && !!names(said, [city])) || serviceOf(said, services) !== null || hostsOf(firm).some((one) => stands(one, said));
}

/** The press since the reading before: an article about each firm by itself, and one line for a portal that wrote about two or more. `from`: that reading, null for a firm that has none. */
export function inPress(firms: { firm: Firm; from: Date | null; news: Article[] | null }[], about: About): { one: Found[]; many: Found[] } {
  const all = firms.flatMap(({ firm, from, news }) => (from ? (news ?? []).filter((one) => new Date(one.at) > from && isAbout(firm, one, about)).map((article) => ({ firmId: firm.id, article })) : []));
  const byHost = [...Map.groupBy(all, ({ article }) => article.host).values()];
  const line = (firmIds: string[], { at, url, title }: Article): Found => ({ kind: "article", firmIds, at, url, before: null, after: title });
  const isShared = (of: typeof all) => new Set(of.map(({ firmId }) => firmId)).size > 1;
  return {
    one: byHost.filter((of) => !isShared(of)).flatMap((of) => of.map(({ firmId, article }) => line([firmId], article))),
    many: byHost.filter(isShared).map((of) => line([...new Set(of.map(({ firmId }) => firmId))], of.toSorted((a, b) => b.article.at.localeCompare(a.article.at))[0].article)),
  };
}

export type Place = { host: string; firms: number };
/** Websites that link to two firms or more, not to us, and did not at the comparison before. Only a whole earlier list can say so. */
export const newPlaces = (then: { list: Place[]; isWhole: boolean } | null, now: { list: Place[] } | null, firmIds: string[]): Found[] =>
  then?.isWhole && now
    ? now.list.filter(({ host }) => !then.list.some((one) => one.host === host)).slice(0, NAMED).map(({ host, firms }) => ({
        // The list says how many of the firms, not which.
        kind: "places", firmIds: firms === firmIds.length ? firmIds : [], at: null, url: `https://${host}/`, before: null, after: firms,
      }))
    : [];

const median = (values: number[]) => {
  const sorted = values.toSorted((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.ceil((sorted.length - 1) / 2)]) / 2;
};
type Votes = { id: string | null; reviews: number | null } | null;
const grownBy = (then: Votes, now: Votes) => (then?.id && then.id === now?.id && then.reviews !== null && now.reviews !== null ? now.reviews - then.reviews : null);
/** Whether their reviews grow faster than ours, over the same time and on the same listings. */
export function reviewsGrown(ours: { then: Votes; now: Votes }, theirs: { firmId: string; then: Votes; now: Votes }[]): { reviews: "faster" | "not" | "unknown"; of: number; change: Found | null } {
  const own = grownBy(ours.then, ours.now);
  const grown = theirs.flatMap(({ firmId, then, now }) => {
    const by = grownBy(then, now);
    return by === null ? [] : [{ firmId, by }];
  });
  if (own === null || !grown.length) return { reviews: "unknown", of: grown.length, change: null };
  const middle = median(grown.map(({ by }) => by));
  const isFaster = middle > 0 && middle > own;
  return { reviews: isFaster ? "faster" : "not", of: grown.length, change: isFaster ? { kind: "reviews", firmIds: grown.map(({ firmId }) => firmId), at: null, url: null, before: own, after: middle } : null };
}
