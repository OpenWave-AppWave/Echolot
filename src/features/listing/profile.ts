import { and, asc, desc, eq, isNotNull, isNull, lte } from "drizzle-orm";
import { z } from "zod";
import { samePhone } from "@/lib/contacts";
import { isOwn, ownOf } from "@/lib/own-address";
import { storable } from "@/lib/storable";
import { db } from "@/platform/db/client";
import { leaderProfile, type ListingNow, OWN_PROFILE, type Profile } from "@/platform/db/listing";
import { followedPhrase, positionReading, providerCall, run, site, siteProbe } from "@/platform/db/schema";
import { type Answer, askNow, placesOf, rowsOf, storedAnswer } from "@/platform/providers/dataforseo";
import { type StepContext, type StepDefinition, StepError } from "@/platform/runs/steps";

export type ListingOf = (siteId: string, until?: Date) => Promise<ListingNow | null>;

const text = z.string().nullish();
const number = z.number().nullish();
const INFO = z.looseObject({
  type: z.literal("google_business_info"), title: z.string(), original_title: text, description: text, category: text, additional_categories: z.array(z.string()).nullish(), cid: text, place_id: text,
  address: text, address_info: z.looseObject({ address: text }).nullish(), phone: text, url: text, total_photos: number, rating: z.looseObject({ value: number, votes_count: number }).nullish(),
  work_time: z.looseObject({ work_hours: z.looseObject({ timetable: z.record(z.string(), z.unknown()).nullish() }).nullish() }).nullish(),
  services: z.array(z.looseObject({ title: text })).nullish(),
});
const LONGEST = 300;
const MOST_SERVICES = 100;
const cut = (value: string | null | undefined, most = LONGEST) => value?.trim().slice(0, most).toWellFormed() || null;

/** What Google shows of a listing. A field the answer does not have at all is not known; one that is there and empty is missing on the listing. */
export function readProfile(answer: Answer<"my_business_info">): Profile | null {
  const [one] = rowsOf(answer, INFO);
  if (!one) return null;
  const said = <T>(key: keyof typeof one, value: T) => (key in one ? value : null);
  return {
    cid: cut(one.cid), placeId: cut(one.place_id), title: cut(one.original_title ?? one.title) ?? "", category: said("category", cut(one.category) ?? ""), more: said("additional_categories", (one.additional_categories ?? []).slice(0, 10).flatMap((name) => cut(name) ?? [])),
    services: one.services ? [...new Set(one.services.flatMap(({ title }) => cut(title) ?? []))].slice(0, MOST_SERVICES) : null,
    hasDescription: said("description", !!one.description?.trim()), hasHours: said("work_time", !!one.work_time?.work_hours?.timetable), phone: said("phone", cut(one.phone, 40) ?? ""), address: said("address_info" in one ? "address_info" : "address", cut(one.address_info?.address ?? one.address) ?? ""),
    url: said("url", one.url && URL.canParse(one.url) ? cut(one.url, 2000)! : ""), photos: one.total_photos ?? null, rating: one.rating?.value ?? null, votes: one.rating?.votes_count ?? null,
  };
}

/** What a listing is asked for by. */
export const idOf = ({ cid, placeId }: Pick<Profile, "cid" | "placeId">) => (/^\d{1,25}$/.test(cid ?? "") ? `cid:${cid}` : /^[\w-]{1,300}$/.test(placeId ?? "") ? `place_id:${placeId}` : null);

/** What every request of one run is about. As it was when the run was made, so that it asks the same after a restart. */
export async function askedAbout({ siteId, runId }: Pick<StepContext, "siteId" | "runId">, listingOf: ListingOf, signal?: AbortSignal) {
  const [found] = await db.select({ site, at: run.createdAt }).from(run).innerJoin(site, eq(site.id, run.siteId)).where(eq(run.id, runId));
  if (!found) throw new StepError("final", "site_gone");
  const { country, language, locationCode } = found.site;
  const location = locationCode ?? (country ? (await placesOf(country, signal))?.code : undefined);
  if (location === undefined || !language) throw new StepError("skip", "no_place");
  const own = (await listingOf(siteId, found.at))?.listings[0];
  const id = own && idOf(own);
  if (!id) throw new StepError("skip", "no_listing");
  return { site: found.site, at: found.at, own, id, place: { location_code: location, language_code: language } };
}

const LEADERS = 3;
const PINNED = z.looseObject({ type: z.string(), rank_group: z.int(), title: text, cid: text, place_id: text, url: text, phone: text });
/** The first firms, other than ours, that Google Maps showed for the main phrase before a moment. None: Maps are not read. */
async function leadersOf(siteId: string, until: Date, isOurs: (one: { id: string; url: string | null; phone: string | null }) => boolean) {
  const [last] = await db
    .select({ callId: positionReading.callId })
    .from(followedPhrase)
    .innerJoin(positionReading, and(eq(positionReading.followedId, followedPhrase.id), eq(positionReading.surface, "maps"), isNull(positionReading.problem)))
    .innerJoin(providerCall, and(eq(providerCall.id, positionReading.callId), isNotNull(providerCall.rawResponseId), lte(providerCall.settledAt, until)))
    .where(and(eq(followedPhrase.siteId, siteId), eq(followedPhrase.onMaps, true), isNull(followedPhrase.endedAt)))
    .orderBy(desc(followedPhrase.core), asc(followedPhrase.addedAt), asc(followedPhrase.id), desc(positionReading.day)).limit(1);
  if (!last?.callId) return [];
  const firms = rowsOf(await storedAnswer(last.callId), PINNED).filter(({ type }) => type === "maps_search").sort((a, b) => a.rank_group - b.rank_group);
  return firms.flatMap(({ cid, place_id: placeId, url, phone }) => {
    const id = idOf({ cid: cid ?? null, placeId: placeId ?? null });
    return id && !isOurs({ id, url: url ?? null, phone: phone ?? null }) ? [id] : [];
  }).slice(0, LEADERS);
}

/** The own listing and those of the firms that lead Maps, each as one unit: `own cid:1`, `1 cid:2`. */
export const readProfiles = (listingOf: ListingOf): StepDefinition => ({
  key: "read_profile",
  provider: "dataforseo",
  apart: true,
  async units(context) {
    const { site: firm, at, own, id } = await askedAbout(context, listingOf, context.signal);
    const [ids, us] = [(await listingOf(context.siteId, at))!.listings.map(idOf), ownOf(firm)];
    const leaders = await leadersOf(context.siteId, at, (one) => ids.includes(one.id) || (!!one.url && isOwn(one.url, us)) || ["same", "spelling"].includes(samePhone(one.phone, own.phone)));
    return [`own ${id}`, ...leaders.map((leader, i) => `${i + 1} ${leader}`)];
  },
  async run(unit, context) {
    const { siteId, runId, runStepId, signal } = context;
    const [whose, keyword] = unit.split(" ");
    const { place } = await askedAbout(context, listingOf, signal);
    const got = await askNow({ endpoint: "my_business_info", params: { keyword, ...place }, rhythm: "daily" }, { siteId, runStepId, unit, signal });
    const profile = readProfile(got);
    const about = { siteId, runId, kind: "listing" as const, address: whose === "own" ? OWN_PROFILE : leaderProfile(Number(whose)), rawResponseId: got.rawResponseId, callId: got.callId, at: got.readAt ?? new Date() };
    return async (tx) => void (await tx.insert(siteProbe).values({ ...about, ...(profile ? { facts: JSON.parse(JSON.stringify(profile), storable) } : { problem: "no_results" }) }));
  },
});
