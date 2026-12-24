import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { isOwn, ownOf, pageKey } from "@/lib/own-address";
import { db } from "@/platform/db/client";
import { page, site, siteChange } from "@/platform/db/schema";
import { contentNow } from "./content/stage";
import type { Joined } from "./content/steps";
import { placesOn } from "./outside/checks";
import { outsideNow } from "./outside/stage";
import { stageNow } from "./stage";

const CHANGES = 20;

/** One address of the website, however it is written; `is` finds the same page in what any feature stored. */
export type SitePage = { address: string; url: string; is(address: string): boolean };

/** The page an address in the browser asks for. Null: it is no address of this website. */
export async function pageOfSite(siteId: string, typed: string): Promise<SitePage | null> {
  const [found] = !typed || typed.length > 2048 ? [] : await db.select().from(site).where(eq(site.id, siteId));
  const [url, key] = [found && URL.parse(typed, `https://${found.host}/`)?.href, found && pageKey(typed, found.host)];
  if (!url || !key || !isOwn(url, ownOf(found))) return null;
  const is = (address: string) => pageKey(address, found.host) === key;
  const known = (await db.select({ address: page.address }).from(page).where(eq(page.siteId, siteId))).find(({ address }) => is(address));
  return { address: known?.address ?? (key.startsWith(`${found.host}/`) ? key.slice(found.host.length) : key === found.host ? "/" : url), url, is };
}

/** Everything the five stages stored about one page. A part that no measurement read is null, which is not "nothing found". */
export async function pageNow(siteId: string, { is }: SitePage, joined: Joined) {
  const [access, content, outside, pages] = await Promise.all([stageNow(siteId), contentNow(siteId, joined), outsideNow(siteId), db.select().from(page).where(eq(page.siteId, siteId))]);
  if (!access) return null;
  const own = pages.filter(({ address }) => is(address));
  const changes = own.length
    ? await db.select({ id: siteChange.id, at: siteChange.at, field: siteChange.field, before: siteChange.before, after: siteChange.after, address: page.address }).from(siteChange).innerJoin(page, eq(page.id, siteChange.pageId)).where(and(inArray(siteChange.pageId, own.map(({ id }) => id)), isNotNull(siteChange.field))).orderBy(desc(siteChange.at), siteChange.id).limit(CHANGES)
    : [];
  const checks = [...(outside ? [...outside.index.checks, ...outside.candidate.checks] : []), ...(access.measured?.checks ?? []), ...(content ? [...content.understanding.checks, ...content.citation.checks] : [])];
  const read = outside && placesOn(outside.outside).filter(({ got }) => got);
  const topics = content?.content.topics.filter(({ state }) => state) ?? [];
  return {
    about: access.about,
    measured: access.measured,
    /** One of the pages that are read in every measurement and looked at for changes. */
    isStudied: own.some(({ studied }) => studied),
    route: access.measured?.material.routes.find(({ address }) => is(address)) ?? null,
    /** How the server answered when only its address was visited, because an assistant had cited it. */
    visit: outside?.outside.visits.find(({ url }) => is(url)) ?? null,
    remarks: checks.filter(({ state, routes }) => (state === "wrong" || state === "maybe") && routes.some(is)),
    isChecked: checks.length > 0,
    google: read?.length ? { read: read.length, at: read.reduce<Date | null>((first, { at }) => (at && (!first || at < first) ? at : first), null), places: read.flatMap(({ phrase, got }) => { const seen = got!.organic?.find(({ url }) => is(url)); return seen ? [{ phrase, rank: seen.rank }] : []; }) } : null,
    /** The questions of customers that were held against the pages, and those that this one answers. */
    questions: topics.length ? { checked: topics.length, here: topics.filter((one) => one.page && is(one.page)) } : null,
    card: content?.content.pages.find((one) => one.reading && is(one.address)) ?? null,
    changes,
  };
}
