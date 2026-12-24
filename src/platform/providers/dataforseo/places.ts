import { z } from "zod";
import { askNow } from "./calls";

const PLACE = z.looseObject({ location_code: z.int(), location_name: z.string(), location_type: z.string() });
export type City = { code: number; name: string; /** Tells two cities of one name apart. */ region: string };

/** The country and its cities in the provider's list, which is free and kept for a day. Null: it does not know the country. */
export async function placesOf(country: string, signal?: AbortSignal): Promise<{ code: number; cities: City[] } | null> {
  const answer = await askNow({ endpoint: "google_places", params: { country: country.toLowerCase() }, rhythm: "daily" }, { siteId: null, signal });
  if (answer.state === "empty") return null;
  const rows = answer.result.flatMap((row) => PLACE.safeParse(row).data ?? []);
  const whole = rows.find(({ location_type: type }) => type === "Country");
  if (!whole) return null;
  const cities = rows.filter(({ location_type: type }) => type === "City").map(({ location_code: code, location_name: name }) => {
    const [first, ...rest] = name.split(",");
    return { code, name: first, region: rest.slice(0, -1).join(", ") };
  });
  return { code: whole.location_code, cities };
}
