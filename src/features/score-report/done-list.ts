import type { RunStatus } from "@/platform/db/schema";

// The definition of done of the playbook for one site. Code decides: verified only what the app itself saw, whole.

export const DONE_ITEMS = ["register", "probe", "consistency_test", "reviews", "language", "lighthouse", "indexing", "listing", "monitoring", "after_deploy", "report"] as const;
export type DoneState = "verified" | "not_verified" | "needs_access";
export type DoneNote =
  | "register" | "register_unread" | "probe_ok" | "probe_flaws" | "probe_unknown" | "consistency_test" | "reviews" | "language" | "lighthouse" | "lighthouse_none"
  | "indexing_missing" | "indexing_old" | "indexing_ok" | "indexing_unknown" | "bing_access" | "bing_old" | "bing_ok" | "bing_unknown" | "listing_read" | "listing_missing" | "listing_map" | "listing_uncertain" | "listing_unread" | "monitoring" | "after_deploy" | "report";
export type DoneRow = { item: (typeof DONE_ITEMS)[number]; state: DoneState; /** Whether it speaks of point zero or of today, and the date of that. */ asOf: "point_zero" | "today"; at: Date; note: DoneNote; /** Said after the note. */ also?: DoneNote; values: Record<string, number> };

export type DoneInput = {
  zero: { at: Date; status: RunStatus };
  today: Date;
  /** Null: nobody has read the facts of the website. */
  register: { confirmed: number; unconfirmed: number; disagreements: number } | null;
  /** The studied pages as point zero read them; null: it asked the website nothing. `null` inside: not known. */
  probe: { pages: number; enters: boolean | null; opens: boolean | null; same: boolean | null } | null;
  /** The titles Google showed; missing: it did not show the website at all. */
  titles: "good" | "wrong" | "missing" | "unknown";
  /** What was known of the titles in Bing. `access`: it was not connected. */
  bing: "good" | "wrong" | "access" | "unknown";
  /** `map`: seen on the map only. `uncertain`: nobody can tell whether there is one. */
  listing: "read" | "missing" | "map" | "uncertain" | "unread";
  /** The lowest accessibility figure of the pages that were measured. */
  accessibility: number | null;
};

export function doneListOf({ zero, today, register, probe, titles, bing, listing, accessibility }: DoneInput): DoneRow[] {
  const then = (item: DoneRow["item"], state: DoneState, note: DoneNote, values: Record<string, number> = {}): DoneRow => ({ item, state, asOf: "point_zero", at: zero.at, note, values });
  const now = (item: DoneRow["item"], state: DoneState, note: DoneNote, values: Record<string, number> = {}): DoneRow => ({ item, state, asOf: "today", at: today, note, values });
  const parts = probe ? [probe.enters, probe.opens, probe.same] : [];
  const isPassed = zero.status === "done" && !!probe && probe.pages > 0 && parts.every((one) => one === true);
  return [
    register ? now("register", "not_verified", "register", register) : now("register", "not_verified", "register_unread"),
    then("probe", isPassed ? "verified" : "not_verified", isPassed ? "probe_ok" : parts.includes(false) ? "probe_flaws" : "probe_unknown", { pages: probe?.pages ?? 0 }),
    now("consistency_test", "needs_access", "consistency_test"),
    now("reviews", "not_verified", "reviews"),
    now("language", "not_verified", "language"),
    // "No drop" needs a figure from before, which point zero is the first to be.
    accessibility === null ? then("lighthouse", "not_verified", "lighthouse_none") : then("lighthouse", "not_verified", "lighthouse", { points: accessibility }),
    // Whether IndexNow works the report does not judge, so this is never verified.
    { ...then("indexing", bing === "access" ? "needs_access" : "not_verified", titles === "missing" ? "indexing_missing" : titles === "wrong" ? "indexing_old" : titles === "good" ? "indexing_ok" : "indexing_unknown"), also: bing === "wrong" ? "bing_old" : bing === "good" ? "bing_ok" : `bing_${bing}` },
    then("listing", "needs_access", `listing_${listing}`),
    now("monitoring", "needs_access", "monitoring"),
    now("after_deploy", "not_verified", "after_deploy"),
    then("report", "verified", "report"),
  ];
}
