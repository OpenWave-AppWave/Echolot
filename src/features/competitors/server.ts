import { and, asc, eq, gt, inArray, isNull, lte, or } from "drizzle-orm";
import { addDays, dayIn } from "@/lib/days";
import { ownOf } from "@/lib/own-address";
import { db } from "@/platform/db/client";
import { firm, followedPhrase, phrase, positionReading, run, site, siteLookalike, siteProbe, sourceDomain } from "@/platform/db/schema";
import { endedZero } from "@/platform/runs/start-run";
import { newestOf, ofDatabases, type Reads, type Traffic, trafficIn } from "./read";
import { type Deps, firmsOf, votesOf } from "./step";
import { KEPT_AWAY, swapOf } from "./swap";
import { type Day, type Held, tableFrom, VALUE_DAYS } from "./table";
import type { Fraction } from "@/lib/comparison";
import { type AiByFirm, type AiRun, type Counted, type Firm, hostsOf, isOf, type NoData, type PhraseRow, type Reading, type SwapProposal, type TableRow } from "./types";

export { type Deps, firmsOf, rivalChanges } from "./step";
export { FIRMS_MOST, keyOf, swapOf } from "./swap";
export type { Traffic } from "./read";
export type * from "./types";

/** The followed phrases with who stood in each result, in the 28 days that end on each of these. */
const daysOf = (siteId: string, ...ends: string[]): Promise<Day[]> =>
  db.select({ followedId: positionReading.followedId, phrase: phrase.text, day: positionReading.day, rank: positionReading.rank, problem: positionReading.problem, top: positionReading.top }).from(positionReading).innerJoin(followedPhrase, eq(followedPhrase.id, positionReading.followedId)).innerJoin(phrase, eq(phrase.id, followedPhrase.phraseId)).where(and(eq(positionReading.siteId, siteId), eq(positionReading.surface, "google"), isNull(followedPhrase.endedAt), or(...ends.map((end) => and(gt(positionReading.day, addDays(end, -VALUE_DAYS)), lte(positionReading.day, end)))))).orderBy(asc(phrase.text), asc(positionReading.day));

const isInactive = (problem: string | null | undefined): NoData => (problem === "module_inactive" ? "no_access" : problem ? "not_read" : "not_measured");
type Links = { domains?: number; isWhole?: boolean };
const countedIn = (row: { facts: unknown; at: Date } | undefined): Counted | null => {
  const { domains, isWhole } = (row?.facts ?? {}) as Links;
  return domains === undefined ? null : { count: domains, isWhole: !!isWhole, at: row!.at };
};

/**
 * The table of the page from what is stored; no provider is asked. `ai`: `recommendedByFirm` of the answers.
 * `phrases`: the rows behind the figure of Google. Null: there is no such site.
 */
export async function tableOf(siteId: string, { ai, listingNow, adsIn }: { ai: AiByFirm | null } & Pick<Deps, "listingNow" | "adsIn">, now = new Date()): Promise<{ rows: TableRow[]; phrases: PhraseRow[]; zeroAt: Date | null } | null> {
  const [[about], zero, firms, bases] = await Promise.all([db.select().from(site).where(eq(site.id, siteId)), endedZero(siteId), firmsOf(siteId), ofDatabases(siteId)]);
  if (!about) return null;
  const [zeroRun] = zero ? await db.select({ at: run.createdAt, finishedAt: run.finishedAt }).from(run).where(eq(run.id, zero.id)) : [];
  const [today, zeroDay] = [dayIn(now, about.timeZone), zeroRun ? dayIn(zeroRun.at, about.timeZone) : null];
  const ids = firms.map(({ id }) => id);
  const [stored, ownNow, ownThen, days, newest] = await Promise.all([
    ids.length ? db.select({ firmId: siteProbe.firmId, runId: siteProbe.runId, address: siteProbe.address, facts: siteProbe.facts, problem: siteProbe.problem, at: siteProbe.at }).from(siteProbe).where(and(inArray(siteProbe.firmId, ids), eq(siteProbe.kind, "firm"))).orderBy(asc(siteProbe.at)) : [],
    votesOf(siteId, listingNow),
    zeroRun ? votesOf(siteId, listingNow, zeroRun.finishedAt ?? zeroRun.at) : null,
    daysOf(siteId, today, ...(zeroDay ? [addDays(zeroDay, VALUE_DAYS - 1)] : [])),
    Promise.all(firms.map(({ id }) => newestOf(id, adsIn))),
  ]);
  // One that was never read at point zero is held against its first reading, and the page says its day.
  const firstOf = ({ id, since }: Firm, part: string) => {
    // One that joined later has no point zero: its first reading would look like the change since then.
    if (!zeroRun || since > zeroRun.at) return undefined;
    const its = stored.filter((one) => one.firmId === id && one.address.startsWith(`${part} `) && !one.problem);
    return its.find(({ runId }) => runId === zero?.id) ?? its[0];
  };
  const heldOf = (one: Firm, reading: Reading): Held => {
    const first = firstOf(one, "listing");
    const listing = (first?.facts as { listing?: { id: string | null; reviews: number | null; rating: number | null } } | undefined)?.listing;
    return {
      listing: { now: reading.listing, then: listing ? { ...listing, at: first!.at } : null, why: reading.problems.listing ? "not_read" : stored.some(({ firmId, address }) => firmId === one.id && address.startsWith("listing ")) ? "no_listing" : "not_measured" },
      clean: { now: reading.clean, then: countedIn(firstOf(one, "clean")), why: one.host ? isInactive(reading.problems.clean) : "no_website" },
    };
  };
  const own = bases.filter(({ kind }) => kind === "links");
  const read = own.filter(({ problem }) => !problem);
  const us = {
    name: about.brand ?? about.host, host: about.host,
    listing: { now: ownNow?.votes ?? null, then: ownThen?.votes ?? null, why: ownNow ? "no_listing" : "not_measured" } as const,
    clean: { now: own[0]?.problem ? null : countedIn(own[0]), then: countedIn(read.find(({ runId }) => runId === zero?.id) ?? read.at(-1)), why: isInactive(own[0]?.problem) },
  };
  return { ...tableFrom({ us, firms: firms.map((one, i) => ({ firm: one, held: heldOf(one, newest[i]) })), ai, days, today, zeroDay, zeroAt: zeroRun?.at ?? null }), zeroAt: zeroRun?.at ?? null };
}

export type FirmSheet = { firm: Firm; reading: Reading; /** Estimated visits from Google, month by month. Null: not known. */ traffic: Traffic | null; /** Followed phrases of the last 28 days where it paid to stand. Null: none was read. */ onPhrases: Fraction | null };
/** All that is stored of one firm on the list, the newest of each part. Null: the site has no such firm. */
export async function sheetOf(siteId: string, firmId: string, adsIn: Reads["adsIn"], now = new Date()): Promise<FirmSheet | null> {
  const [found, [about]] = await Promise.all([firmsOf(siteId).then((firms) => firms.find(({ id }) => id === firmId)), db.select({ timeZone: site.timeZone }).from(site).where(eq(site.id, siteId))]);
  if (!found) return null;
  const [reading, bases, days] = await Promise.all([newestOf(firmId, adsIn), ofDatabases(siteId), daysOf(siteId, dayIn(now, about.timeZone))]);
  const read = days.flatMap(({ followedId, top }) => (top && !("unread" in top) ? [{ followedId, isPaid: top.paid.some((one) => isOf(one, hostsOf(found))) }] : []));
  const phrasesOf = (rows: typeof read) => new Set(rows.map(({ followedId }) => followedId)).size;
  return { onPhrases: read.length ? { hits: phrasesOf(read.filter(({ isPaid }) => isPaid)), of: phrasesOf(read) } : null, firm: found, reading, traffic: trafficIn(bases.find(({ kind, problem }) => kind === "labs" && !problem)?.facts, found.host) };
}

/** The one proposal to change the list, or none. `runs`: the two newest measurements that can be compared. The click computes it again. */
export async function swapProposal(siteId: string, runs: AiRun[], now = new Date()): Promise<SwapProposal | null> {
  const [[about], all, lookalikes] = await Promise.all([db.select().from(site).where(eq(site.id, siteId)), db.select().from(firm).where(eq(firm.siteId, siteId)).orderBy(asc(firm.since), asc(firm.name)), db.select({ value: siteLookalike.value }).from(siteLookalike).where(and(eq(siteLookalike.siteId, siteId), eq(siteLookalike.kind, "host")))]);
  if (!about) return null;
  const today = dayIn(now, about.timeZone);
  const days = await daysOf(siteId, today);
  const hosts = [...new Set([...days.flatMap(({ top }) => (top && !("unread" in top) ? Object.keys(top.organic) : [])), ...runs.flatMap(({ others }) => others.flatMap(({ host }) => host ?? []))])];
  const typed = hosts.length ? await db.select({ host: sourceDomain.host }).from(sourceDomain).where(and(inArray(sourceDomain.host, hosts), eq(sourceDomain.type, "competitor"))) : [];
  return swapOf({ firms: all.filter(({ until }) => !until), left: all.flatMap(({ until, ...one }) => (until ? [{ ...one, until }] : [])), refused: about.swapRefused, days, runs, ofFirms: new Set(typed.map(({ host }) => host)), never: [...ownOf(about).map(({ host }) => host), ...lookalikes.map(({ value }) => value)], today, now });
}
export { KEPT_AWAY };
