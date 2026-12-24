import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { siteAddress } from "@/lib/site-address";
import { db } from "@/platform/db/client";
import { BUSINESS_TYPES, fact, finding, firm, GENDERS, page, PLATFORMS, run, runStep, site, VOICES } from "@/platform/db/schema";
import { StepError } from "@/platform/runs/steps";
import { type Competitor, competitorsOf } from "./competitors";
import { languageOf, platformOf } from "./html";
import { citiesNamed, type City, placesOf } from "./market";
import { isCountry, isLanguage, timeZoneOf } from "./places";
import { proposalsOf } from "./proposal";
import { needsJavaScript, readingsOf, usable, visited } from "./readings";
import { kindOf } from "./routes";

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
});
export type ProfileInput = z.infer<typeof PROFILE_INPUT>;

/** One firm is known by its website, or by its listing when it has none. */
const firmKey = ({ host, cid }: { host: string | null; cid: string | null }) => host ?? `cid:${cid}`;
export type ProposedFirm = Competitor & { key: string; /** Already on the list of the site. */ active: boolean };
const SEEN = z.object({ searches: z.number(), asked: z.number(), maps: z.number(), phrases: z.number().nullable() });
const NOT_SEEN = { searches: 0, asked: 0, maps: 0, phrases: null };
/** The counts behind a firm, as they were when it was put on the list. */
const seenOf = (reason: string): z.infer<typeof SEEN> => {
  try {
    return SEEN.parse(JSON.parse(reason));
  } catch {
    return NOT_SEEN;
  }
};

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

  const { competitors } = await proposalsOf(siteId);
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

    const market = competitors?.market;
    const otherMarket = Boolean(market && (market.country !== country || market.language !== language || (city ? market.locationCode !== city.code : market.city !== null)));
    const active = await tx.select().from(firm).where(and(eq(firm.siteId, siteId), isNull(firm.until)));
    const offered = firmsOf(active, competitors && !otherMarket ? competitorsOf(competitors, saved.host) : []);
    const gone = active.filter(({ host, listingId }) => !input.firms.includes(firmKey({ host, cid: listingId })));
    if (gone.length) await tx.update(firm).set({ until: new Date() }).where(inArray(firm.id, gone.map(({ id }) => id)));
    const added = offered.filter((one) => !one.active && input.firms.includes(one.key));
    if (added.length) await tx.insert(firm).values(added.map(({ name, host, cid, searches, asked, maps, phrases }) => ({ siteId, name, host, listingId: cid, reason: JSON.stringify({ searches, asked, maps, phrases }) })));
    return { ok: true, otherMarket: otherMarket && input.firms.some((key) => !active.some(({ host, listingId }) => firmKey({ host, cid: listingId }) === key)) };
  });
}

/** Addresses of this website as its pages are stored, the home page always among them; null when one is of another website. */
function pagesOf(typed: string[], { displayUrl, host, basePath }: typeof site.$inferSelect) {
  const home = new URL(displayUrl);
  const found = new Map([[home.pathname, { address: home.pathname, kind: "home" as ReturnType<typeof kindOf> }]]);
  for (const one of typed) {
    const url = URL.parse(one, home);
    if (!url || !/^https?:$/.test(url.protocol) || siteAddress(url.href)?.host !== host || (basePath && url.pathname !== basePath && !url.pathname.startsWith(`${basePath}/`))) return null;
    if (!found.has(url.pathname)) found.set(url.pathname, { address: url.pathname, kind: kindOf(url.pathname) });
  }
  return [...found.values()];
}

/** Everything the screen of a site's profile shows: what is saved, what is proposed, and how the reading went. */
export async function profileOf(siteId: string) {
  const [[saved], proposals, pages, active, [latest]] = await Promise.all([
    db.select().from(site).where(eq(site.id, siteId)),
    proposalsOf(siteId),
    db.select().from(page).where(and(eq(page.siteId, siteId), eq(page.studied, true))).orderBy(page.createdAt, page.address),
    activeFirms(siteId),
    db.select().from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "recognition"))).orderBy(desc(run.createdAt)).limit(1),
  ]);
  if (!saved) return null;
  const [steps, readings, facts, contradictions] = latest
    ? await Promise.all([
        db.select().from(runStep).where(eq(runStep.runId, latest.id)).orderBy(runStep.position),
        readingsOf(latest.id),
        db.$count(fact, and(eq(fact.siteId, siteId), isNull(fact.until))),
        db.$count(finding, and(eq(finding.siteId, siteId), eq(finding.runId, latest.id))),
      ])
    : [[], [], 0, 0];
  const home = readings.find((one) => one.page.kind === "home");
  const { profile, technologies, competitors } = proposals;
  const html = home?.html?.rawResponseId && latest ? await visited({ runId: latest.id }, "html", home.page.address) : null;
  const firms = firmsOf(active, competitors ? competitorsOf(competitors, saved.host) : []);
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
        firms: firms.map(({ key }) => key),
      };
  return {
    site: saved, run: latest ?? null, steps, proposals, pages, firms, values, facts, contradictions,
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
