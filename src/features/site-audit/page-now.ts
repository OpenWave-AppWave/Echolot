import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { isOwn, ownOf, pageKey } from "@/lib/own-address";
import { db } from "@/platform/db/client";
import { page, site, siteChange, siteProbe } from "@/platform/db/schema";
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
  if (!url || !/^https?:/.test(url) || !key || !isOwn(url, ownOf(found))) return null;
  const is = (address: string) => pageKey(address, found.host) === key;
  const known = (await db.select({ address: page.address }).from(page).where(eq(page.siteId, siteId))).find(({ address }) => is(address));
  return { address: known?.address ?? (key.startsWith(`${found.host}/`) ? key.slice(found.host.length) : key === found.host ? "/" : url), url, is };
}

/** `new`: no measurement held it yet. `failed`: it was to be read and was not. `apart`: it is not among the studied pages. */
export type PageState = "read" | "failed" | "new" | "apart";

/** Everything the five stages stored about one page. A part that no measurement read is null, which is not "nothing found". */
export async function pageNow(siteId: string, { is }: SitePage, joined: Joined) {
  const [access, content, outside, pages] = await Promise.all([stageNow(siteId), contentNow(siteId, joined), outsideNow(siteId), db.select().from(page).where(eq(page.siteId, siteId))]);
  if (!access) return null;
  const own = pages.filter(({ address }) => is(address));
  const changes = own.length
    ? await db.select({ id: siteChange.id, at: siteChange.at, field: siteChange.field, before: siteChange.before, after: siteChange.after, address: page.address }).from(siteChange).innerJoin(page, eq(page.id, siteChange.pageId)).where(and(inArray(siteChange.pageId, own.map(({ id }) => id)), isNotNull(siteChange.field))).orderBy(desc(siteChange.at), siteChange.id).limit(CHANGES)
    : [];
  // Every time its page was read, also by a look between two measurements: nothing can be compared before the second one.
  const looks = own.length
    ? await db.select({ at: siteProbe.at }).from(siteProbe).where(and(inArray(siteProbe.pageId, own.map(({ id }) => id)), eq(siteProbe.kind, "page"), eq(siteProbe.agent, "browser"), sql`${siteProbe.facts}->>'page' is not null`)).orderBy(desc(siteProbe.at)).limit(2)
    : [];
  const isStudied = own.some(({ studied }) => studied);
  const stateOf = (run: unknown, one: { isRead: boolean } | undefined): PageState => (one ? (one.isRead ? "read" : "failed") : !run || isStudied ? "new" : "apart");
  const route = access.measured?.material.routes.find(({ address }) => is(address)) ?? null;
  const held = content?.content.pages.find(({ address }) => is(address));
  const checks = [...(outside ? [...outside.index.checks, ...outside.candidate.checks] : []), ...(access.measured?.checks ?? []), ...(content ? [...content.understanding.checks, ...content.citation.checks] : [])];
  const places = outside && placesOn(outside.outside);
  const read = places?.filter(({ got }) => got);
  const topics = content?.content.topics.filter(({ state }) => state) ?? [];
  return {
    about: access.about,
    measured: access.measured,
    /** One of the pages that are read in every measurement and looked at for changes. */
    isStudied,
    route,
    state: stateOf(access.measured, route ? { isRead: !!route.facts } : undefined),
    /** When each of the runs behind the sheet began. */
    at: { access: access.measured?.run.createdAt ?? null, content: content?.run.createdAt ?? null, outside: outside?.run.createdAt ?? null },
    /** How the server answered when only its address was visited, because an assistant had cited it. */
    visit: outside?.outside.visits.find(({ url }) => is(url)) ?? null,
    remarks: checks.filter(({ state, routes }) => (state === "wrong" || state === "maybe") && routes.some(is)),
    /** Null without phrases that could be read; `phrases` says whether there were any to read. */
    phrases: places?.length ?? null,
    google: read?.length ? { read: read.length, at: read.reduce<Date | null>((first, { at }) => (at && (!first || at < first) ? at : first), null), places: read.flatMap(({ phrase, got }) => { const seen = got!.organic?.find(({ url }) => is(url)); return seen ? [{ phrase, rank: seen.rank }] : []; }) } : null,
    /** The questions of customers that were held against the pages, and those that this one answers. */
    questions: { state: stateOf(content, held && { isRead: !!held.reading }), checked: topics.length, here: topics.filter((one) => one.page && is(one.page)) },
    card: held?.reading ? held : null,
    changes,
    looks: { count: looks.length, at: looks.at(0)?.at ?? null },
  };
}
