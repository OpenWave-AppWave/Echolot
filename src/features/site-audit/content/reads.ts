import { z } from "zod";
import { pageOf } from "@/lib/own-address";
import { evened } from "@/lib/text";
import { type Answer, rowsOf } from "@/platform/providers/dataforseo";
import { StepError } from "@/platform/runs/steps";

// The answers of the provider about whole pages and the whole website, in the form the checks read.

const cut = (text: string, most = 300) => text.replaceAll("\0", "").slice(0, most).toWellFormed();
const text = z.string().nullish().catch(null);
const share = z.number().min(0).max(1).nullish().catch(null);
const AUDIT = z.looseObject({ score: z.number().nullish().catch(null), title: text, numericValue: z.number().nullish().catch(null), details: z.looseObject({ items: z.array(z.looseObject({ node: z.looseObject({ snippet: text, selector: text }).nullish().catch(null) }).catch({})).nullish().catch(null) }).nullish().catch(null) });
const LIGHTHOUSE = z.looseObject({
  lighthouseVersion: z.string(),
  runtimeError: z.looseObject({ code: z.string() }).nullish().catch(null),
  audits: z.record(z.string(), AUDIT.catch({})),
  categories: z.looseObject({ performance: z.looseObject({ score: share }).nullish(), accessibility: z.looseObject({ score: share, auditRefs: z.array(z.looseObject({ id: z.string(), weight: z.number().catch(0) })) }).nullish() }),
});
/** One measurement of one page on a phone. Points are of 100; null is "not measured". */
export type Lighthouse = { version: string; performance: number | null; accessibility: number | null; /** Milliseconds, and the shift without a unit. */ lcp: number | null; tbt: number | null; cls: number | null; failed: { id: string; title: string; count: number; examples: string[] }[] };
export function readLighthouse(answer: Answer): Lighthouse {
  const read = answer.state === "empty" ? undefined : LIGHTHOUSE.safeParse(answer.result[0]).data;
  // A page that did not open has no points; it is no page with zero.
  if (!read || read.runtimeError) throw new StepError("unit", "not_understood");
  const { performance, accessibility } = read.categories;
  const points = (one: { score?: number | null } | null | undefined) => (one?.score == null ? null : Math.round(one.score * 100));
  const value = (id: string) => read.audits[id]?.numericValue ?? null;
  const failed = (accessibility?.auditRefs ?? []).filter(({ id, weight }) => weight > 0 && read.audits[id]?.score === 0).slice(0, 60).map(({ id }) => {
    const { title, details } = read.audits[id];
    const items = details?.items ?? [];
    return { id: cut(id, 60), title: cut(title ?? id), count: items.length, examples: items.flatMap(({ node }) => node?.snippet ?? node?.selector ?? []).slice(0, 5).map((one) => cut(evened(one))) };
  });
  return { version: cut(read.lighthouseVersion, 20), performance: points(performance), accessibility: points(accessibility), lcp: value("largest-contentful-paint"), tbt: value("total-blocking-time"), cls: value("cumulative-layout-shift"), failed };
}

const PICTURE = z.looseObject({ items: z.array(z.looseObject({ image: z.string() })) });
/** Where the picture waits, or null when the page gave none. */
export const pictureIn = (answer: Answer): string | null => (answer.state === "empty" ? null : (PICTURE.safeParse(answer.result[0]).data?.items[0]?.image ?? null));

const SUMMARY = z.looseObject({
  crawl_progress: z.string(),
  crawl_status: z.looseObject({ max_crawl_pages: z.number().nullish(), pages_crawled: z.number() }),
  crawl_stop_reason: text,
  domain_info: z.looseObject({ extended_crawl_status: text }).nullish().catch(null),
});
type CrawlSummary = { status: string; crawled: number; most: number | null; stopped: string | null };
export function readCrawl(answer: Answer): CrawlSummary {
  const read = answer.state === "empty" ? undefined : SUMMARY.safeParse(answer.result[0]).data;
  if (read?.crawl_progress !== "finished") throw new StepError("unit", "not_understood");
  return { status: cut(read.domain_info?.extended_crawl_status ?? "unknown", 60), crawled: read.crawl_status.pages_crawled, most: read.crawl_status.max_crawl_pages ?? null, stopped: read.crawl_stop_reason ? cut(read.crawl_stop_reason, 60) : null };
}

const PAGE = z.looseObject({ resource_type: text, url: z.string(), status_code: z.number().nullish().catch(null), meta: z.looseObject({ title: text, canonical: text }).nullish().catch(null), checks: z.looseObject({ is_orphan_page: z.boolean().nullish().catch(null) }).nullish().catch(null) });
type CrawledPage = { url: string; status: number | null; title: string | null; canonical: string | null; orphan: boolean };
export const readCrawlPages = (answer: Answer): CrawledPage[] =>
  rowsOf(answer, PAGE).filter(({ resource_type: type }) => type === "html" || type === "broken").map(({ url, status_code, meta, checks }) => ({ url: cut(url, 2000), status: status_code ?? null, title: meta?.title ? cut(evened(meta.title)) : null, canonical: meta?.canonical ? cut(meta.canonical, 2000) : null, orphan: checks?.is_orphan_page === true }));

const LINK = z.looseObject({ type: text, link_from: z.string(), link_to: z.string(), text: text, page_to_status_code: z.number().nullish().catch(null) });
export type CrawledLink = { from: string; to: string; text: string | null; status: number | null };
/** Links that a person follows. A link to a file of the design is not one. */
export const readCrawlLinks = (answer: Answer): CrawledLink[] =>
  rowsOf(answer, LINK).filter(({ type }) => type === "anchor" || type === "image").map((one) => ({ from: cut(one.link_from, 2000), to: cut(one.link_to, 2000), text: one.text ? cut(evened(one.text)) : null, status: one.page_to_status_code ?? null }));
/** Where the next part of the list begins. */
export const nextOf = (answer: Answer): string | null => (answer.state === "empty" ? null : (z.looseObject({ search_after_token: z.string().min(1) }).safeParse(answer.result[0]).data?.search_after_token ?? null));

const SHOWN = 50;
export type CrawlFacts = CrawlSummary & {
  /** Pages that answered with 200. */
  read: number;
  broken: { to: string; status: number; from: string[]; count: number }[]; brokenLinks: number;
  orphans: string[]; orphanPages: number;
  titles: { title: string; pages: string[]; count: number }[]; repeatedTitles: number;
  links: number;
  /** Not every part of the list of links was read. */
  linksPartly: boolean;
};
/** A page that is gone or broken. One that asks for a password or refuses a machine is neither. */
const isBroken = (status: number | null): status is number => status === 404 || status === 410 || (status !== null && status >= 500);
export function crawlFacts(summary: CrawlSummary, pages: CrawledPage[], links: CrawledLink[], linksPartly: boolean): CrawlFacts {
  const broken = Map.groupBy(links.filter(({ status }) => isBroken(status)), ({ to }) => to);
  const good = pages.filter(({ status }) => status === 200);
  // A copy that names its original has the same title on purpose.
  const titled = Map.groupBy(good.filter(({ url, title, canonical }) => title && (!canonical || pageOf(canonical) === pageOf(url))), ({ title }) => title!.toLowerCase());
  const repeated = [...titled.values()].map((group) => ({ title: group[0].title!, pages: [...new Set(group.map(({ url }) => url))] })).filter(({ pages: all }) => new Set(all.map(pageOf)).size > 1);
  const orphans = good.filter(({ orphan }) => orphan).map(({ url }) => url);
  return {
    ...summary,
    read: good.length,
    broken: [...broken].map(([to, all]) => ({ to, status: all[0].status!, from: [...new Set(all.map(({ from }) => from))].slice(0, 5), count: all.length })).sort((a, b) => b.count - a.count).slice(0, SHOWN),
    brokenLinks: broken.size,
    orphans: orphans.slice(0, SHOWN),
    orphanPages: orphans.length,
    titles: repeated.map(({ title, pages: all }) => ({ title, pages: all.slice(0, 5), count: all.length })).slice(0, SHOWN),
    repeatedTitles: repeated.length,
    links: links.length,
    linksPartly,
  };
}
