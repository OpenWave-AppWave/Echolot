import { and, eq, gt, gte, inArray, isNotNull, isNull, lte, max, or } from "drizzle-orm";
import { isOwn, ownOf } from "@/lib/own-address";
import { db } from "@/platform/db/client";
import { isHeld } from "@/platform/db/google-schema";
import { answer, answerSource, bingFeed, bingRow, botHit, copilotImport, copilotRow, followedPhrase, googleSource, page, pageInspection, phrase, positionReading, run, searchRow, site, sitemapAddress } from "@/platform/db/schema";
import { AFTER_MS, BEFORE_MS, type Seen, type Sighting } from "./contradiction";

const day = (at: Date) => at.toISOString().slice(0, 10);
/** A day as a moment: its middle, so that no time zone moves it over a limit. */
const noon = (value: string) => new Date(`${value}T12:00:00Z`);

/** Every stored sign of the website around one run, from the tables of the other features. Only its own addresses. */
export async function seenBy(siteId: string, runId: string): Promise<Seen | null> {
  const [[about], [of]] = await Promise.all([
    db.select({ host: site.host, basePath: site.basePath, typedAddress: site.typedAddress, displayUrl: site.displayUrl }).from(site).where(eq(site.id, siteId)),
    db.select({ from: run.createdAt, until: run.finishedAt }).from(run).where(eq(run.id, runId)),
  ]);
  if (!about || !of) return null;
  const own = ownOf(about);
  const since = new Date(of.from.getTime() - BEFORE_MS);
  const to = new Date((of.until ?? new Date()).getTime() + AFTER_MS);
  const [first, last] = [day(since), day(to)];
  const [source] = await db.select({ property: googleSource.property, dataProperty: googleSource.dataProperty, sync: googleSource.sync }).from(googleSource).where(and(eq(googleSource.siteId, siteId), eq(googleSource.kind, "gsc")));
  const held = isHeld(source);
  const [readings, searched, inspected, cited, visits, inBing, inCopilot, addresses, feeds] = await Promise.all([
    db.select({ day: positionReading.day, surface: positionReading.surface, rank: positionReading.rank, url: positionReading.url, inPack: positionReading.inPack, phrase: phrase.text })
      .from(positionReading).innerJoin(followedPhrase, eq(followedPhrase.id, positionReading.followedId)).innerJoin(phrase, eq(phrase.id, followedPhrase.phraseId))
      .where(and(eq(positionReading.siteId, siteId), isNull(positionReading.problem), gte(positionReading.day, first), lte(positionReading.day, last))),
    held
      ? db.select({ keys: searchRow.keys, day: max(searchRow.day) }).from(searchRow).where(and(eq(searchRow.siteId, siteId), eq(searchRow.grain, "page"), eq(searchRow.scope, "all"), gt(searchRow.impressions, 0), gte(searchRow.day, first), lte(searchRow.day, last))).groupBy(searchRow.keys)
      : [],
    held
      ? db.select({ day: pageInspection.day, lastCrawl: pageInspection.lastCrawl, address: page.address }).from(pageInspection).innerJoin(page, eq(page.id, pageInspection.pageId)).where(and(eq(pageInspection.siteId, siteId), eq(pageInspection.verdict, "PASS"), gte(pageInspection.day, first), lte(pageInspection.day, last)))
      : [],
    db.select({ url: answerSource.url, at: answer.answeredAt }).from(answerSource).innerJoin(answer, eq(answer.id, answerSource.answerId)).where(and(eq(answer.siteId, siteId), inArray(answer.platform, ["google_overview", "google_ai_mode"]), gte(answer.answeredAt, since), lte(answer.answeredAt, to))),
    db.select({ bot: botHit.bot, kind: botHit.kind, host: botHit.host, path: botHit.path, at: max(botHit.at) }).from(botHit).where(and(eq(botHit.siteId, siteId), eq(botHit.verdict, "verified"), eq(botHit.status, 200), gte(botHit.at, since), lte(botHit.at, to))).groupBy(botHit.bot, botHit.kind, botHit.host, botHit.path),
    db.select({ url: bingRow.key, day: max(bingRow.day) }).from(bingRow).where(and(eq(bingRow.siteId, siteId), eq(bingRow.grain, "page"), gt(bingRow.impressions, 0), gte(bingRow.day, first), lte(bingRow.day, last))).groupBy(bingRow.key),
    db.select({ url: copilotRow.key, day: max(copilotImport.toDay) }).from(copilotRow).innerJoin(copilotImport, eq(copilotImport.id, copilotRow.importId)).where(and(eq(copilotRow.siteId, siteId), eq(copilotImport.report, "pages"), gte(copilotImport.toDay, first), lte(copilotImport.fromDay, last))).groupBy(copilotRow.key),
    db.select({ url: sitemapAddress.url, at: sitemapAddress.seenAt }).from(sitemapAddress).where(and(eq(sitemapAddress.siteId, siteId), gte(sitemapAddress.seenAt, since), lte(sitemapAddress.seenAt, to))),
    db.select({ at: bingFeed.lastCrawl }).from(bingFeed).where(and(eq(bingFeed.siteId, siteId), isNotNull(bingFeed.lastCrawl), or(isNull(bingFeed.urls), gt(bingFeed.urls, 0)))),
  ]);
  const at = (address: string) => new URL(address, about.displayUrl).href;
  // A path that a visitor typed: joined as text, so that `//host` names no other server, and never a reason to stop.
  const origin = new URL(about.displayUrl).origin;
  const visited = (path: string) => URL.parse(origin + path)?.href;
  const signs: Sighting[] = [
    ...readings.map((one): Sighting => ({ store: "positions", at: noon(one.day), phrase: one.phrase, rank: one.rank, inPack: !!one.inPack, maps: one.surface === "maps", url: one.url ?? undefined })),
    ...searched.map((one): Sighting => ({ store: "search_console", at: noon(one.day!), url: one.keys[0] })),
    ...inspected.map((one): Sighting => ({ store: "inspection", at: noon(one.day), crawled: one.lastCrawl, url: at(one.address) })),
    ...cited.flatMap((one): Sighting[] => (one.at ? [{ store: "ai_answers", at: one.at, url: one.url }] : [])),
    // A line without a host was given to this website by a member.
    ...visits.flatMap((one): Sighting[] => (!one.host || isOwn(`https://${one.host}${about.basePath}/`, own) ? [{ store: "bots", at: one.at!, bot: one.bot, kind: one.kind, url: visited(one.path) }] : [])),
    ...inBing.map((one): Sighting => ({ store: "bing", at: noon(one.day!), url: one.url })),
    ...inCopilot.flatMap((one): Sighting[] => (one.url ? [{ store: "copilot", at: noon(one.day!), url: one.url }] : [])),
    ...addresses.map((one): Sighting => ({ store: "sitemap", at: one.at, url: one.url })),
    ...feeds.map((one): Sighting => ({ store: "sitemap_read", at: one.at! })),
    ...(held ? (source!.sync.sitemaps ?? []).flatMap((one): Sighting[] => (one.lastDownloaded ? [{ store: "sitemap_read", at: new Date(one.lastDownloaded) }] : [])) : []),
  ];
  // A sitemap read says nothing about one address; everything else counts only for an address of the website.
  return { host: about.host, from: of.from, until: of.until, all: signs.filter((one) => one.store === "sitemap_read" || (one.store === "positions" && !one.url) || (!!one.url && isOwn(one.url, own))) };
}
