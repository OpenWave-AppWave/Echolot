import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { siteAddress } from "@/lib/site-address";
import { db } from "@/platform/db/client";
import { BUSINESS_TYPES, firm, GENDERS, page, PLATFORMS, type ProposalField, run, runStep, site, VOICES } from "@/platform/db/schema";
import { type City, placesOf } from "@/platform/providers/dataforseo";
import { StepError } from "@/platform/runs/steps";
import { type Competitor, competitorsOf, type Own } from "./competitors";
import { languageOf } from "@/lib/html";
import { factsOf, lastRegister } from "./facts";
import { citiesNamed, isOther } from "./market";
import { isCountry, isLanguage, timeZoneOf } from "./places";
import { proposalDates, type Proposals, proposalsOf } from "./proposal";
import { needsJavaScript, readingsOf, usable, visited } from "./readings";
import { kindOf } from "@/lib/routes";

export const MOST_PAGES = 8;
export const MOST_FIRMS = 5;

const line = z.string().trim().max(200);
const lines = z.array(line).max(50).transform((all) => [...new Set(all.filter(Boolean))]);
const choice = <T extends readonly [string, ...string[]]>(values: T) => z.enum(values).nullable();
export const PROFILE_INPUT = z.object({
  brand: line.min(1), brandVariants: lines, businessType: choice(BUSINESS_TYPES), country: z.string().refine(isCountry), language: z.string().refine(isLanguage),
  city: line, /** Chosen among cities of one name. */ cityCode: z.int().positive().nullable(), services: lines, pages: lines, platform: choice(PLATFORMS), voice: choice(VOICES), gender: choice(GENDERS),
  /** Which of the proposed firms and of those already there stay. */
  firms: z.array(z.string().max(300)).max(MOST_FIRMS),
  /** Those the form showed. One that was added meanwhile is not taken off by a form that never saw it. */
  seen: z.array(z.string().max(300)).max(50).optional(),
});
export type ProfileInput = z.infer<typeof PROFILE_INPUT>;

/** One firm is known by its website, or by its listing when it has none. */
const firmKey = ({ host, cid }: { host: string | null; cid: string | null }) => host ?? `cid:${cid}`;
export type ProposedFirm = Competitor & { key: string; /** Already on the list of the site. */ active: boolean };
const SEEN = z.object({ searches: z.number(), asked: z.number(), maps: z.number(), mapsAsked: z.number(), phrases: z.number().nullable() });
const NOT_SEEN = { searches: 0, asked: 0, maps: 0, mapsAsked: 0, phrases: null };
/** The counts behind a firm, as they were when it was put on the list. */
const seenOf = (reason: string): z.infer<typeof SEEN> => {
  try {
    return SEEN.parse(JSON.parse(reason));
  } catch {
    return NOT_SEEN;
  }
};

/** How the site itself may appear among the firms. */
function ownOf({ host, brand, brandVariants, city }: typeof site.$inferSelect, { profile, listing }: Proposals): Own {
  const names = [brand, ...brandVariants, profile?.brand, profile?.fullName, ...(profile?.variants ?? [])].filter((one) => typeof one === "string");
  const cities = [city, profile?.city, profile?.cityEnglish].filter((one) => typeof one === "string");
  return { host, names: [...names, ...names.flatMap((name) => cities.map((one) => `${name} ${one}`))], cids: (listing?.found ?? []).flatMap(({ cid }) => cid ?? []) };
}

const activeFirms = (siteId: string) => db.select().from(firm).where(and(eq(firm.siteId, siteId), isNull(firm.until))).orderBy(firm.since);

/** The firms to choose from: those there are and those the last recognition saw. */
function firmsOf(active: (typeof firm.$inferSelect)[], proposed: Competitor[]): ProposedFirm[] {
  const seen = new Map(proposed.map((one) => [firmKey(one), one]));
  const kept = active.map(({ name, host, listingId, reason }) => ({ host, name, cid: listingId, bestRank: null, ...seenOf(reason), key: firmKey({ host, cid: listingId }), active: true }));
  return [...kept, ...[...seen].filter(([key]) => !kept.some((one) => one.key === key)).map(([key, one]) => ({ ...one, key, active: false }))];
}

/** Saves what a person confirmed. Every city is one of the provider's list, so that later questions are asked from there. */
export async function confirmProfile(siteId: string, memberId: string, input: ProfileInput): Promise<{ ok: true; /** The firms were read for another market and were not saved. */ otherMarket: boolean } | { ok: false; error: string; /** To choose from, when several have the name. */ cities?: City[] }> {
  const [saved] = await db.select().from(site).where(eq(site.id, siteId));
  if (!saved) return { ok: false, error: "site_gone" };
  const addresses = pagesOf(input.pages, saved);
  if (!addresses) return { ok: false, error: "pages_elsewhere" };
  if (addresses.length > MOST_PAGES) return { ok: false, error: "pages_too_many" };

  let city: City | null = null;
  if (input.city) {
    try {
      const cities = citiesNamed((await placesOf(input.country))?.cities ?? [], [input.city]);
      const proposal = (await proposalsOf(siteId)).profile;
      // The list knows "Krakow" and "Warsaw"; the page says "Warszawa".
      const found = cities.length || proposal?.city !== input.city ? cities : citiesNamed((await placesOf(input.country))?.cities ?? [], [proposal.cityEnglish]);
      city = found.length === 1 ? found[0] : (found.find(({ code }) => code === input.cityCode) ?? null);
      if (!found.length) return { ok: false, error: "city_unknown" };
      if (!city) return { ok: false, error: "city_several", cities: found.slice(0, 20) };
    } catch (error) {
      if (error instanceof StepError) return { ok: false, error: "city_unchecked" };
      throw error;
    }
  }

  const { competitors, ...proposals } = await proposalsOf(siteId);
  return db.transaction(async (tx) => {
    const [now] = await tx.select().from(site).where(eq(site.id, siteId)).for("update");
    if (!now) return { ok: false, error: "site_gone" };
    const { brand, brandVariants, businessType, country, language, services, platform, voice, gender } = input;
    await tx
      .update(site)
      .set({
        brand, brandVariants, businessType, country, language, services, platform, voice, gender: voice === "i" ? gender : null, city: input.city || null, locationCode: city?.code ?? null,
        ...(now.country !== country && { timeZone: timeZoneOf(country) }), confirmedAt: new Date(), confirmedBy: memberId,
      })
      .where(eq(site.id, siteId));

    await tx.update(page).set({ studied: false }).where(eq(page.siteId, siteId));
    for (const { address, kind } of addresses) await tx.insert(page).values({ siteId, address, kind, studied: true }).onConflictDoUpdate({ target: [page.siteId, page.address], set: { studied: true } });

    const otherMarket = Boolean(competitors && isOther(competitors.market, { country, language, locationCode: city?.code ?? null }));
    const active = await tx.select().from(firm).where(and(eq(firm.siteId, siteId), isNull(firm.until)));
    const offered = firmsOf(active, competitors && !otherMarket ? competitorsOf(competitors, ownOf(saved, proposals)) : []);
    const gone = active.filter(({ host, listingId }) => {
      const key = firmKey({ host, cid: listingId });
      return !input.firms.includes(key) && (!input.seen || input.seen.includes(key));
    });
    if (gone.length) await tx.update(firm).set({ until: new Date() }).where(inArray(firm.id, gone.map(({ id }) => id)));
    const added = offered.filter((one) => !one.active && input.firms.includes(one.key)).slice(0, MOST_FIRMS - (active.length - gone.length));
    if (added.length) await tx.insert(firm).values(added.map(({ name, host, cid, searches, asked, maps, mapsAsked, phrases }) => ({ siteId, name, host, listingId: cid, reason: JSON.stringify({ searches, asked, maps, mapsAsked, phrases }) })));
    return { ok: true, otherMarket: otherMarket && input.firms.some((key) => !active.some(({ host, listingId }) => firmKey({ host, cid: listingId }) === key)) };
  });
}

/** Addresses of this website as its pages are stored, the home page always among them; null when one is of another website. */
function pagesOf(typed: string[], { displayUrl, host, basePath }: typeof site.$inferSelect) {
  const home = new URL(displayUrl);
  const found = new Map([[home.pathname, { address: home.pathname, kind: "home" as ReturnType<typeof kindOf> }]]);
  for (const one of typed) {
    const url = URL.parse(one, home);
    if (!url || !/^https?:$/.test(url.protocol) || siteAddress(url.href)?.host !== host || url.pathname.length > 2000 || (basePath && url.pathname !== basePath && !url.pathname.startsWith(`${basePath}/`))) return null;
    if (!found.has(url.pathname)) found.set(url.pathname, { address: url.pathname, kind: kindOf(url.pathname) });
  }
  return [...found.values()];
}

/** Everything the screen of a site's profile shows: what is saved, what is proposed, and how the reading went. */
export async function profileOf(siteId: string) {
  const [[saved], proposals, pages, active, [latest], dates, facts, { findings }] = await Promise.all([
    db.select().from(site).where(eq(site.id, siteId)),
    proposalsOf(siteId),
    db.select().from(page).where(and(eq(page.siteId, siteId), eq(page.studied, true))).orderBy(page.createdAt, page.address),
    activeFirms(siteId),
    db.select().from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "recognition"))).orderBy(desc(run.createdAt)).limit(1),
    proposalDates(siteId),
    factsOf(siteId),
    lastRegister(siteId),
  ]);
  if (!saved) return null;
  const [steps, readings] = latest
    ? await Promise.all([
        db.select().from(runStep).where(eq(runStep.runId, latest.id)).orderBy(runStep.position),
        readingsOf(latest.id),
      ])
    : [[], []];
  const home = readings.find((one) => one.page.kind === "home");
  const { profile, technologies, competitors } = proposals;
  const html = home?.html?.rawResponseId && latest ? await visited({ runId: latest.id }, "html", home.page.address) : null;
  // Firms that were seen in another market are not offered for this one.
  const otherMarket = Boolean(saved.confirmedAt && competitors && isOther(competitors.market, saved));
  const firms = firmsOf(active, competitors && !otherMarket ? competitorsOf(competitors, ownOf(saved, proposals)) : []);
  // A confirmed site shows what was confirmed; before that, every field starts from its proposal.
  const values = saved.confirmedAt
    ? { ...saved, firms: active.map(({ host, listingId }) => firmKey({ host, cid: listingId })) }
    : {
        brand: profile?.brand ?? null,
        brandVariants: [...new Set([profile?.fullName, ...(profile?.variants ?? [])].filter((one) => one && one !== profile?.brand) as string[])],
        businessType: profile?.businessType ?? null,
        country: profile?.country ?? null,
        language: profile?.language ?? (html && languageOf(html.text)?.slice(0, 2)) ?? null,
        city: profile?.city ?? null,
        services: profile?.services ?? [],
        platform: platformOf(html?.text ?? null, technologies?.groups.flatMap(({ names }) => names) ?? []),
        voice: profile?.voice ?? null,
        gender: profile?.gender ?? null,
        // Who competes is for a person to say: nobody is chosen in advance.
        firms: [],
      };
  return {
    site: saved, run: latest ?? null, steps, proposals, pages, firms, otherMarket, values, facts: facts.length, contradictions: findings.length,
    /** When a proposal was read, if that was before the last run. */
    before: (field: ProposalField) => (dates[field] && latest && dates[field].at < latest.createdAt ? dates[field].at : null),
    /** Changes when there is something new to fill the form with. */
    version: Object.values(proposals).length ? `${latest?.id}-${Object.keys(proposals).length}-${latest?.finishedAt?.getTime() ?? 0}` : "",
    reading: {
      home,
      read: readings.filter((one) => usable(one)).length,
      all: readings.length,
      unread: readings.filter((one) => !usable(one)).map((one) => ({ address: one.page.address, problem: one.js?.problem ?? one.plain?.problem ?? one.html?.problem ?? null })),
      scripted: readings.filter(needsJavaScript).map((one) => ({ address: one.page.address, plain: one.plain!.words!, js: one.js!.words! })),
    },
  };
}
export type Profile = NonNullable<Awaited<ReturnType<typeof profileOf>>>;

/** What the website is built with, from what its own page names. Null when no page was read. */
export function platformOf(html: string | null, technologies: string[]): "nextjs" | "wordpress" | "other" | null {
  const names = technologies.map((name) => name.toLowerCase());
  if (names.includes("wordpress") || /\/wp-(?:content|includes)\//.test(html ?? "")) return "wordpress";
  if (names.includes("next.js") || /\/_next\/|__NEXT_DATA__/.test(html ?? "")) return "nextjs";
  return html || names.length ? "other" : null;
}
