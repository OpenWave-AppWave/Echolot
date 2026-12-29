import type { TaskReason } from "@/platform/db/schema";
import { evidenceOf } from "./evidence";
import { ARTICLE_CODE, isOfGroup, isOfLinks, isOfRivals, REGISTER_CODES, REVIEW_CODES, SYMPTOM_CODES, TOPIC_CODE } from "./matters";
import { placeOf } from "./proposals";

// Where a task sends a person: the pages it names, the panel to change them in and the screen that shows the proof.

type About = { place: string; reasons: TaskReason[] };
export type PageLink = { /** The path, as the page sheet takes it. */ address: string; url: string };
export type Panel = { key: "gsc" | "bing" | "business" | "wordpress"; href: string };

/** The pages a task names, each once. Only of this website: an address comes from a website or an answer and may lead anywhere. */
export function pagesOf({ place, reasons }: About, host: string): PageLink[] {
  const own = new URL(`https://${host}/`);
  const named = [place, ...reasons.flatMap(({ details: { routes, sides } }) => [...(Array.isArray(routes) ? routes : []), ...(Array.isArray(sides) ? sides.map((side: { address?: unknown } | null) => side?.address) : [])])];
  const found = new Map<string, PageLink>();
  for (const one of named) {
    const address = typeof one === "string" ? placeOf(one, host) : "";
    const url = address.startsWith("/") ? URL.parse(address, own) : null;
    // "//elsewhere.example" starts like a path.
    if (url?.host === own.host) found.set(url.href, { address, url: url.href });
  }
  return [...found.values()];
}

const LISTING = ["listing", "listing_twice", "listing_fields", "reviews", "review_reply"];

/** The panels in which the change is made or asked for. `property`: the one of Search Console, when the site has one. */
export function panelOf(task: About & { matter: string; area: string }, { host, basePath, platform }: { host: string; basePath: string; platform: string | null }, property: string | null): Panel[] {
  const { matter } = task;
  const inspect = () => `https://search.google.com/search-console/inspect?${new URLSearchParams({ resource_id: property!, id: pagesOf(task, host)[0]?.url ?? `https://${host}${basePath}/` })}`;
  const panels: Panel[] = [];
  if (matter === "reindex" || matter === "google_missing") panels.push({ key: "gsc", href: property ? inspect() : "https://search.google.com/search-console" });
  if (matter === "reindex" || matter === "bing_page") panels.push({ key: "bing", href: "https://www.bing.com/webmasters/" });
  if (LISTING.includes(matter)) panels.push({ key: "business", href: "https://business.google.com/" });
  if (platform === "wordpress" && task.area !== "off_site" && matter !== "bing_page" && matter !== "google_missing") panels.push({ key: "wordpress", href: `https://${host}/wp-admin/` });
  return panels;
}

const has = (list: readonly string[], code: string) => list.includes(code);
const ON_GOOGLE = ["phrases_low", "page_type_mismatch"];
const ON_LISTING = ["listing_missing", "listing_twice", "listing_fields", "reviews_below_median", ...REVIEW_CODES];
/** One value stands on the listing and the other on a page or in the register: both are on the task's own page. */
const NOWHERE = ["contact_differs", "contact_spelling"];

/** The screen that shows what the task was found in, led by the reason whose number stands on the page; null when there is none. */
export function evidenceHref(siteId: string, task: About & { id: string }, host: string): string | null {
  const ordered = task.reasons.toSorted((a, b) => Number(a.evidence === "hypothesis") - Number(b.evidence === "hypothesis"));
  const reason = ordered.find((one) => evidenceOf([one])) ?? ordered[0];
  if (!reason || has(NOWHERE, reason.code)) return null;
  const { code } = reason;
  const site = `/sites/${siteId}`;
  // The list names each website with the answers that rest on it.
  if (isOfLinks(code) || code === "absent_rankings") return `${site}/google/links`;
  if (code === ARTICLE_CODE) return `${site}/questions/articles`;
  if (has(SYMPTOM_CODES, code)) return `${site}/ai`;
  if (code === TOPIC_CODE) return `${site}/questions`;
  if (isOfGroup(code)) return `${site}/topics`;
  if (isOfRivals(code)) return `${site}/competitors`;
  if (has(REGISTER_CODES, code)) return `${site}/facts`;
  if (has(ON_LISTING, code)) return `${site}/listing`;
  if (ON_GOOGLE.includes(code)) return `${site}/google`;
  const [page] = pagesOf({ place: task.place, reasons: [reason] }, host);
  return page ? `${site}/tasks/${task.id}?${new URLSearchParams({ page: page.address })}` : null;
}
