import { onePrice } from "@/lib/terms";
import { loose } from "@/lib/text";
import type { TaskReason } from "@/platform/db/schema";
import { isOfGroup, REGISTER_CODES, SYMPTOM_CODES, TOPIC_CODE } from "./matters";

/** The key of a sentence under `tasks.proof`, with its numbers. */
type Found = { key: string; values: Record<string, number> };
export type Evidence = Found & { measuredAt: string };

/** Fewer answers than this say nothing of a question. */
const FEWEST = 3;
/** Lists that name each thing once, all of it about this task. A list cut short, or one shared by many pages, is no number of the task. */
const LISTS: Record<string, string> = {
  robots_blocks_bot: "bots", bot_refused: "bots", real_bot_access: "bots", sitemap_route_missing: "routes", listing_fields: "missing",
  name_collision: "hosts", profiles_unlisted: "unlisted", contact_differs: "fields", contact_spelling: "fields", about_contact: "pagesMissing", behind_cited: "features", test_copy: "files",
};
const COUNTS = ["resources_blocked", "orphan_pages", "wp_sitemap_noise"];

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const sizeOf = (value: unknown) => (Array.isArray(value) ? new Set(value).size : 0);
/** "x of y", only when both were counted. */
const share = (key: string, hits: unknown, of: unknown): Found | null => (isNumber(hits) && isNumber(of) && of > 0 ? { key, values: { hits, of } } : null);
const count = (key: string, many: unknown): Found | null => (isNumber(many) && many > 0 ? { key, values: { count: many } } : null);

/** How many things the values say, however they are written. A price nobody can read leaves the count open, which is 0. */
function versionsOf(code: string, values: string[]) {
  if (!code.includes("price")) return new Set(values.map(loose)).size;
  if (!values.every((value) => onePrice(value, value))) return 0;
  return values.filter((value, i) => !values.slice(0, i).some((other) => onePrice(value, other))).length;
}

function evidenceIn({ code, details }: TaskReason): Found | null {
  if (isOfGroup(code)) return count("demand", details.demand);
  if ((SYMPTOM_CODES as readonly string[]).includes(code)) return share(code, details.hits, details.of);
  // Two listings of one firm often have one name and street.
  if (code === "listing_twice") return count(code, Array.isArray(details.listings) ? details.listings.length : 0);
  if (code in LISTS) return count(code, sizeOf(details[LISTS[code]]));
  if (COUNTS.includes(code)) return count(code, details.count);
  if ((REGISTER_CODES as readonly string[]).includes(code)) {
    const versions = versionsOf(code, (Array.isArray(details.sides) ? details.sides : []).map(({ value }: { value: string }) => value));
    return versions > 1 ? count("versions", versions) : null;
  }
  switch (code) {
    case "rivals_reviews_faster":
      return count(code, details.firms);
    case "linked_dead":
    case "paid_link_plain":
      return count(code, details.count);
    case TOPIC_CODE: {
      const { hits, of } = (details.vacant ?? {}) as { hits?: number; of?: number };
      return (hits && of && of >= FEWEST ? share("vacant", hits, of) : null) ?? count("demand", details.demand);
    }
    case "phrases_low":
      return share(code, details.ten, details.read);
    case "page_type_mismatch":
      return share(code, sizeOf(details.phrases), details.judged);
    case "reviews_below_median":
      return isNumber(details.reviews) && isNumber(details.median) ? { key: code, values: { reviews: details.reviews, median: details.median } } : null;
    case "reviews_unanswered":
      return count(code, details.waiting);
    case "reviews_unanswered_low":
      return share(code, details.low, details.waiting);
    case "card_low": {
      // "/oferta: 12 / 40", one line for the page of the task.
      const [line, ...others] = Array.isArray(details.points) ? details.points : [];
      const found = others.length ? null : /: (\d+) \/ (\d+)$/.exec(`${line}`);
      return found && share(code, Number(found[1]), Number(found[2]));
    }
    default:
      return null;
  }
}

/** What was measured for this very task: the first of its reasons that holds a number, one that was measured before a guess. Null when none does. */
export function evidenceOf(reasons: TaskReason[]): Evidence | null {
  const ordered = reasons.toSorted((a, b) => Number(a.evidence === "hypothesis") - Number(b.evidence === "hypothesis"));
  for (const one of ordered) {
    const found = evidenceIn(one);
    if (found) return { ...found, measuredAt: one.measuredAt };
  }
  return null;
}
