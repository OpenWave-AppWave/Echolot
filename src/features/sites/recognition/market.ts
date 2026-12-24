import { and, eq } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { type BusinessType, page, site } from "@/platform/db/schema";
import { type City, placesOf } from "@/platform/providers/dataforseo";
import { StepError } from "@/platform/runs/steps";
import type { Competition } from "./competitors";
import { proposalsOf } from "./proposal";

const bare = (name: string) => name.toLowerCase().replaceAll("ł", "l").normalize("NFD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** The cities of the list that carry one of these names; the list writes them in English and without local letters. */
export const citiesNamed = (cities: City[], names: (string | null)[]) => {
  const wanted = names.flatMap((name) => (name ? [bare(name)] : []));
  return cities.filter(({ name }) => wanted.includes(bare(name)));
};

/** A page says "w Krakowie"; people search for "Kraków". Where the page declines the name, the list has its basic form. */
const inBasicForm = (said: string | null, city: City | null) => (city && said && bare(said) !== bare(city.name) ? city.name : said);

/** Whether something was read for another market than the one that is saved now. */
export const isOther = (market: Competition["market"], { country, language, locationCode }: { country: string | null; language: string | null; locationCode: number | null }) =>
  market.country !== country || market.language !== language || (locationCode ? market.locationCode !== locationCode : market.city !== null);

export type Market = Competition["market"] & { countryCode: number; businessType: BusinessType; brand: string | null; services: string[] };

/**
 * For whom the site is measured: what a person confirmed, else what the recognition proposes. Without a type, pages, a country
 * and a language there is none, and nothing paid is asked about it.
 */
export async function marketOf(siteId: string, signal?: AbortSignal): Promise<Market> {
  const [[saved], proposals, pages] = await Promise.all([db.select().from(site).where(eq(site.id, siteId)), proposalsOf(siteId), db.$count(page, and(eq(page.siteId, siteId), eq(page.studied, true)))]);
  if (!saved) throw new StepError("final", "site_gone");
  const { profile } = proposals;
  const [businessType, country, language] = [saved.businessType ?? profile?.businessType, saved.country ?? profile?.country, saved.language ?? profile?.language];
  if (!businessType || !country || !language || !pages) throw new StepError("final", "market_unknown");
  const places = await placesOf(country, signal);
  if (!places) throw new StepError("final", "market_unknown");
  const found = saved.confirmedAt ? places.cities.filter(({ code }) => code === saved.locationCode) : citiesNamed(places.cities, [profile?.city ?? null, profile?.cityEnglish ?? null]);
  // Two cities of one name: nobody but a person can say which.
  const city = found.length === 1 ? found[0] : null;
  return {
    businessType, country, language, countryCode: places.code, locationCode: city?.code ?? places.code,
    city: saved.confirmedAt ? saved.city : inBasicForm(profile?.city ?? null, city),
    brand: saved.brand ?? profile?.brand ?? null,
    services: saved.confirmedAt ? saved.services : (profile?.services ?? []),
  };
}
