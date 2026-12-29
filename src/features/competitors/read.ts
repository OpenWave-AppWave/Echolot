import { and, asc, desc, eq, inArray, isNotNull, or } from "drizzle-orm";
import { EMPTY_WORDS, visibleText } from "@/lib/html";
import { siteAddress } from "@/lib/site-address";
import { termsIn } from "@/lib/terms";
import { wordCount } from "@/lib/text";
import { db } from "@/platform/db/client";
import { siteProbe } from "@/platform/db/schema";
import { readRaw } from "@/platform/providers/raw-answer";
import type { Article, Counted, Page, Post, Reading, Said } from "./types";

// The one place that knows how the audit stores what it read of a competitor.

export type Row = typeof siteProbe.$inferSelect;
/** What the feature of the audit reads; the worker passes it in. */
export type Reads = {
  /** Null: this is no page. */
  saidOn: (html: string, address: string) => Said | null;
  adsIn: (row: Pick<Row, "facts" | "callId">) => Promise<{ recent: number; isWhole: boolean; first: string | null } | null>;
};

const LONGEST_HTML = 40 * 1024 * 1024;
/** A stranger decides how many a page has. Its amounts and headings are cut to as many. */
const MOST_TERMS = 100;
type PageFacts = { page?: Said | null; challenge?: boolean };
/** A page that answered, is no challenge and says something without a script. Null: nothing may be concluded from it. */
export async function pageIn({ address, statusCode, problem, facts, rawResponseId }: Row, saidOn: Reads["saidOn"]): Promise<Page | null> {
  const { page, challenge } = facts as PageFacts;
  if (problem || statusCode !== 200 || challenge || !page) return null;
  const answer = (await readRaw(rawResponseId, LONGEST_HTML)) as { text?: string; address?: string } | null;
  const html = answer?.text ?? "";
  const text = visibleText(html);
  if (wordCount(text) < EMPTY_WORDS) return null;
  // The row of our own page holds a path; the answer holds the whole address.
  const said = saidOn(html, answer?.address ?? address);
  return said && { url: address, title: said.title, headings: said.headings, amounts: said.amounts.toSorted(), types: said.types.toSorted(), terms: termsIn(text).slice(0, MOST_TERMS).sort() };
}

/** The rows of one firm as one reading. `pages`: those that could be read, as the caller reads them. */
export async function readingIn(rows: Row[], pages: Page[], adsIn: Reads["adsIn"]): Promise<Reading> {
  const all = (kind: Row["kind"], part: string) => rows.filter((one) => one.kind === kind && one.address.startsWith(`${part} `));
  const part = <T>(name: string): { facts: T; row: Row } | null => {
    const row = all("firm", name).find(({ problem }) => !problem);
    return row ? { facts: row.facts as T, row } : null;
  };
  const linksOf = (name: string): (Counted & { hosts: string[] | null }) | null => {
    const found = part<{ domains?: number; isWhole?: boolean; hosts?: string[] }>(name);
    return found?.facts.domains === undefined ? null : { count: found.facts.domains, isWhole: !!found.facts.isWhole, hosts: found.facts.hosts ?? null, at: found.row.at };
  };
  const [robots] = all("firm_file", "robots");
  const visits = rows.filter(({ kind }) => kind === "firm_page");
  const isAnswering = visits.some(({ statusCode }) => statusCode !== null);
  const sitemap = all("firm_file", "sitemap")[0]?.facts as { total?: number; partly?: boolean; isCut?: boolean; first?: string[] } | undefined;
  const listing = part<{ listing?: { id: string | null; reviews: number | null; rating: number | null } }>("listing");
  const ads = part<Row["facts"]>("ads");
  const shown = ads && (await adsIn(ads.row));
  const [posts, news] = [part<{ posts?: Post[] }>("posts"), part<{ articles?: Article[] }>("news")];
  return {
    site: !robots ? "none" : visits.some(({ problem }) => problem === "robots_refused") && !isAnswering ? "refused" : isAnswering ? "read" : "silent",
    addresses: sitemap?.total ? { list: sitemap.first ?? [], isWhole: !sitemap.partly && !sitemap.isCut } : null,
    pages,
    listing: listing?.facts.listing ? { id: listing.facts.listing.id, reviews: listing.facts.listing.reviews, rating: listing.facts.listing.rating, at: listing.row.at } : null,
    ads: ads && shown ? { count: shown.recent, isWhole: shown.isWhole, first: shown.first, at: ads.row.at } : null,
    clean: linksOf("clean"),
    fresh: linksOf("links"),
    posts: posts && { list: posts.facts.posts ?? [], at: posts.row.at },
    seen: part<{ pages?: string[] }>("pages")?.facts.pages ?? null,
    news: news && { list: (news.facts.articles ?? []).filter(({ title }) => title), at: news.row.at },
    problems: Object.fromEntries(rows.flatMap(({ kind, address, problem }) => (kind === "firm" && problem ? [[address.split(" ")[0], problem]] : []))),
  };
}

const FIRM_KINDS = ["firm", "firm_page", "firm_file"] as const;
/** What a run read of a firm, with its pages as they were then. Null: it read nothing of it. */
export async function readingOf(runId: string, firmId: string, { saidOn, adsIn }: Reads): Promise<Reading | null> {
  const rows = await db.select().from(siteProbe).where(and(eq(siteProbe.runId, runId), eq(siteProbe.firmId, firmId), inArray(siteProbe.kind, [...FIRM_KINDS]))).orderBy(asc(siteProbe.at));
  if (!rows.length) return null;
  const pages: Page[] = [];
  // One after another: each may be megabytes.
  for (const row of rows.filter(({ kind }) => kind === "firm_page")) {
    const page = await pageIn(row, saidOn);
    if (page) pages.push(page);
  }
  return readingIn(rows, pages, adsIn);
}

/** The newest that is known of a firm, each part from the last run that has it; its pages as they were stored. */
export async function newestOf(firmId: string, adsIn: Reads["adsIn"]): Promise<Reading> {
  const rows = await db.selectDistinctOn([siteProbe.kind, siteProbe.address]).from(siteProbe).where(and(eq(siteProbe.firmId, firmId), inArray(siteProbe.kind, [...FIRM_KINDS]))).orderBy(siteProbe.kind, siteProbe.address, desc(siteProbe.at));
  const last = rows.filter(({ kind }) => kind === "firm_file").toSorted((a, b) => b.at.getTime() - a.at.getTime())[0]?.runId;
  // A firm that got a website is stored under another key since then: the newest comes first.
  const now = rows.filter(({ kind, runId }) => kind === "firm" || runId === last).sort((a, b) => b.at.getTime() - a.at.getTime());
  const pages = now.flatMap(({ kind, address, statusCode, problem, facts }) => {
    const { page, challenge } = facts as PageFacts;
    return kind === "firm_page" && page && !problem && !challenge && statusCode === 200 ? [{ url: address, title: page.title, headings: page.headings, amounts: page.amounts, types: page.types, terms: [] }] : [];
  });
  return readingIn(now, pages, adsIn);
}

/** Our own pages as a run read them. A page that is not there any more is none. */
export async function ownPagesOf(runId: string, saidOn: Reads["saidOn"]) {
  const rows = await db.select().from(siteProbe).where(and(eq(siteProbe.runId, runId), eq(siteProbe.kind, "page"), eq(siteProbe.agent, "browser"), isNotNull(siteProbe.pageId)));
  const pages: { id: string; page: Page | null }[] = [];
  for (const row of rows) if (row.statusCode !== 404 && row.statusCode !== 410) pages.push({ id: row.pageId!, page: await pageIn(row, saidOn) });
  return pages;
}

/** Websites that link to several competitors and not to us, as a run read them. */
export async function placesOf(runId: string) {
  const [row] = await db.select({ facts: siteProbe.facts, problem: siteProbe.problem }).from(siteProbe).where(and(eq(siteProbe.runId, runId), eq(siteProbe.kind, "links"), eq(siteProbe.address, "places")));
  const { places, isWhole } = (row?.facts ?? {}) as { places?: { host: string; firms: number }[]; isWhole?: boolean };
  return places && !row.problem ? { list: places, isWhole: !!isWhole } : null;
}

/** Our clean linking domains and the estimated visits of every website, the newest first. */
export const ofDatabases = (siteId: string) =>
  db.select({ kind: siteProbe.kind, address: siteProbe.address, facts: siteProbe.facts, problem: siteProbe.problem, at: siteProbe.at, runId: siteProbe.runId }).from(siteProbe).where(and(eq(siteProbe.siteId, siteId), or(and(eq(siteProbe.kind, "links"), eq(siteProbe.address, "clean")), and(eq(siteProbe.kind, "labs"), eq(siteProbe.address, "traffic"))))).orderBy(desc(siteProbe.at));
export type Traffic = { month: string; visits: number | null; phrases: number | null }[];
export const trafficIn = (facts: Record<string, unknown> | undefined, host: string | null): Traffic | null => {
  const of = host && siteAddress(host)?.host;
  return (of && (facts as { sites?: { host: string; months: Traffic }[] } | undefined)?.sites?.find((one) => one.host === of)?.months) || null;
};
