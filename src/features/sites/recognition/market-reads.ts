import { z } from "zod";
import type { Answer } from "@/platform/providers/dataforseo";
import { StepError } from "@/platform/runs/steps";

// What each answer about a website holds for its profile. Text the provider sends is as foreign as the website's own.

const text = z.string().nullish();
function rowsOf<T>(answer: Answer, row: z.ZodType<T>): T[] {
  const items = answer.state === "empty" ? [] : ((answer.result[0] as { items?: unknown[] | null } | null)?.items ?? []);
  const rows = items.flatMap((one) => row.safeParse(one).data ?? []);
  // Rows that cannot be read are not "nothing found".
  if (items.length && !rows.length) throw new StepError("unit", "not_understood");
  return rows;
}

const TECHNOLOGIES = z.looseObject({ technologies: z.record(z.string(), z.record(z.string(), z.array(z.string()))).nullish() });
/** Under the provider's own names of the groups, such as "cms" or "cdn". */
export function readTechnologies(answer: Answer<"domain_technologies">) {
  const read = answer.state === "empty" || !answer.result[0] ? null : TECHNOLOGIES.safeParse(answer.result[0]);
  if (read && !read.success) throw new StepError("unit", "not_understood");
  const found = read?.data.technologies;
  return { groups: Object.values(found ?? {}).flatMap((groups) => Object.entries(groups).map(([group, names]) => ({ group, names }))) };
}

const DOMAIN = z.looseObject({ created_datetime: text });
export const readAge = (answer: Answer<"domain_age">) => ({ created: /^\d{4}-\d\d-\d\d/.exec(rowsOf(answer, DOMAIN)[0]?.created_datetime ?? "")?.[0] ?? null });

const LISTING = z.looseObject({ title: z.string(), category: text, phone: text, cid: text, place_id: text, address_info: z.looseObject({ city: text }).nullish(), rating: z.looseObject({ value: z.number().nullish(), votes_count: z.number().nullish() }).nullish() });
export const readListings = (answer: Answer<"listings">) => ({
  found: rowsOf(answer, LISTING).map((one) => ({ title: one.title, city: one.address_info?.city ?? null, category: one.category ?? null, phone: one.phone ?? null, rating: one.rating?.value ?? null, votes: one.rating?.votes_count ?? null, cid: one.cid ?? null, placeId: one.place_id ?? null })),
});

const SHARED = z.looseObject({ domain: z.string(), intersections: z.number() });
export const readShared = (answer: Answer<"site_competitors">) => rowsOf(answer, SHARED).map(({ domain: host, intersections: phrases }) => ({ host, phrases }));
