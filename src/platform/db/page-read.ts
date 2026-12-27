import { and, eq, gt, isNull, lt, lte, max, or } from "drizzle-orm";
import { isOwn, ownOf, pageKey, pageOf } from "@/lib/own-address";
import { bingCopies } from "./bing-pages";
import { db } from "./client";
import { answer, answerSource, bingPage, botHit, page, pageInspection, site, siteSource } from "./schema";

/** A page that was changed, as `pageKey` writes it, and when. `isTitle`: a new title is a part of the change, so a copy with it is a new copy. */
export type ChangedPage = { page: string; at: Date; isTitle: boolean };
/** Pages that were read again. Null: the source is not connected and shows none, or nobody asked the assistants since, so nobody knows. */
export type PageReads = Record<"google" | "bing" | "bots" | "cited", Set<string> | null>;

/** Which changed pages were read again after their change and until a moment, by each source that can show it. */
export async function pageReads(siteId: string, changed: ChangedPage[], until: Date): Promise<PageReads> {
  const [[about], connected] = await Promise.all([
    db.select({ host: site.host, basePath: site.basePath, typedAddress: site.typedAddress, displayUrl: site.displayUrl }).from(site).where(eq(site.id, siteId)),
    db.select({ kind: siteSource.kind }).from(siteSource).where(and(eq(siteSource.siteId, siteId), or(eq(siteSource.state, "connected"), eq(siteSource.state, "needs_attention")))),
  ]);
  const changes = new Map(changed.map((one) => [one.page, one]));
  const seenIn = (rows: { page: string | null; at: Date | null }[]) => new Set(rows.flatMap(({ page, at }) => (page && at && changes.has(page) && at > changes.get(page)!.at ? [page] : [])));
  const orUnknown = (kind: (typeof connected)[number]["kind"], seen: Set<string>) => (seen.size || connected.some((one) => one.kind === kind) ? seen : null);
  if (!about || !changed.length) return { google: orUnknown("gsc", new Set()), bing: orUnknown("bing", new Set()), bots: orUnknown("logs", new Set()), cited: null };
  const from = new Date(Math.min(...changed.map(({ at }) => at.getTime())));
  const [inspected, visited, hits, sources, copies, answers] = await Promise.all([
    db.select({ address: page.address, at: max(pageInspection.lastCrawl) }).from(pageInspection).innerJoin(page, eq(page.id, pageInspection.pageId)).where(and(eq(pageInspection.siteId, siteId), gt(pageInspection.lastCrawl, from), lte(pageInspection.lastCrawl, until))).groupBy(page.address),
    // What Bing got with an error is no copy.
    db.select({ address: page.address, at: max(bingPage.lastCrawl) }).from(bingPage).innerJoin(page, eq(page.id, bingPage.pageId)).where(and(eq(bingPage.siteId, siteId), gt(bingPage.lastCrawl, from), lte(bingPage.lastCrawl, until), or(isNull(bingPage.status), lt(bingPage.status, 400)))).groupBy(page.address),
    db.select({ host: botHit.host, path: botHit.path, at: max(botHit.at) }).from(botHit).where(and(eq(botHit.siteId, siteId), eq(botHit.verdict, "verified"), eq(botHit.kind, "page"), eq(botHit.status, 200), eq(botHit.isTest, false), gt(botHit.at, from), lte(botHit.at, until))).groupBy(botHit.host, botHit.path),
    db.select({ url: answerSource.url, at: max(answer.answeredAt) }).from(answerSource).innerJoin(answer, eq(answer.id, answerSource.answerId)).where(and(eq(answer.siteId, siteId), eq(answerSource.cited, true), gt(answer.answeredAt, from), lte(answer.answeredAt, until))).groupBy(answerSource.url),
    changed.some(({ isTitle }) => isTitle) ? bingCopies(siteId, until) : null,
    db.$count(answer, and(eq(answer.siteId, siteId), eq(answer.state, "valid"), gt(answer.answeredAt, from), lte(answer.answeredAt, until))),
  ]);
  const own = ownOf(about);
  // A path that a visitor typed is joined as text, so that `//host` names no other server.
  const { origin } = new URL(about.displayUrl);
  const byAddress = (rows: { address: string; at: Date | null }[]) => rows.map(({ address, at }) => ({ page: pageKey(address, about.host), at }));
  const titles = (copies ?? []).flatMap(({ address, state, copied }) => {
    const key = pageKey(address, about.host);
    return state === "current" && copied && key && changes.get(key)?.isTitle ? [{ page: key, at: copied.at }] : [];
  });
  return {
    google: orUnknown("gsc", seenIn(byAddress(inspected))),
    bing: orUnknown("bing", seenIn([...byAddress(visited), ...titles])),
    // A line without a host was given to this website by a member.
    bots: orUnknown("logs", seenIn(hits.flatMap(({ host, path, at }) => (!host || isOwn(`https://${host}${about.basePath}/`, own) ? [{ page: pageOf(origin + path), at }] : [])))),
    cited: answers ? seenIn(sources.map(({ url, at }) => ({ page: pageOf(url), at }))) : null,
  };
}
