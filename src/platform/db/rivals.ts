import { and, asc, desc, eq, gte, like, lt, lte, ne, or } from "drizzle-orm";
import { db } from "./client";
import { firm, run, siteProbe } from "./schema";

// What the confirmed competitors changed between two comparisons, as a repeated measurement found and stored it. The feature of
// the audit reads their websites, the feature of competitors compares, and the report and the rounds read what came out.

export const CHANGE_KINDS = ["new_page", "gone_page", "rebuilt", "title", "headings", "price", "term", "structured", "ads_new", "ads_on_phrases", "post", "article", "domains", "places", "reviews"] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];
/** Where a change goes: the task of a question, the task of a page of ours, the places for links, the task of the listing, or nowhere. */
export const CONSEQUENCES = ["topic", "our_page", "place", "listing", "inform"] as const;
export type Consequence = (typeof CONSEQUENCES)[number];
export type Change = {
  kind: ChangeKind;
  /** The firms it is about: one, or all of those a portal wrote about or links to. */
  firmIds: string[];
  /** When it happened, if anybody says so. Null: some time between the two readings. */
  at: string | null;
  /** The page, the post or the article it is seen on. */
  url: string | null;
  before: string | number | null;
  after: string | number | null;
  /** Of how many the two numbers are, when both times hold the same ones. */
  of?: number;
  consequence: Consequence;
  topicId?: string;
};
/** What of a firm two readings could be held against each other. */
export type ComparedPart = "site" | "listing" | "ads" | "links" | "posts" | "news";
/** Of one firm: what changed since an earlier reading. `from` null: nothing to compare with yet. */
export type FirmChanges = { from: string | null; to: string; parts: ComparedPart[]; changes: Change[] };
/** Across the firms, with what tells whether a reason that came from them still stands. */
export type AcrossChanges = Omit<FirmChanges, "parts"> & {
  /** Of each question: whether our pages or the register say a price and a term. Null: nobody read them. */
  have: Record<string, { price: boolean | null; term: boolean | null }>;
  /** Whether their reviews grow faster than ours. */
  reviews: "faster" | "not" | "unknown";
  /** How many firms the median of reviews rests on. */
  reviewsOf: number;
};
/** Under what the changes are kept: `changes <id>` of a firm, `changes` across them. */
export const CHANGES = "changes";

/** Days between two comparisons. */
export const COMPARED_EVERY = 28;
const DAY = 86_400_000;

/** The newest comparison that was made, other than by the run `not`. */
export async function lastComparison(siteId: string, not?: string): Promise<{ runId: string; at: Date; facts: AcrossChanges } | null> {
  const [found] = await db.select({ runId: siteProbe.runId, at: siteProbe.at, facts: siteProbe.facts }).from(siteProbe)
    .where(and(eq(siteProbe.siteId, siteId), eq(siteProbe.kind, "web"), eq(siteProbe.address, CHANGES), not ? ne(siteProbe.runId, not) : undefined)).orderBy(desc(siteProbe.at)).limit(1);
  return found ? { ...found, facts: found.facts as AcrossChanges } : null;
}

/** Whether this run compares the competitors: a repeated measurement, 28 days after the last comparison or after point zero. */
export async function comparisonDue(runId: string): Promise<boolean> {
  const [found] = await db.select({ siteId: run.siteId, kind: run.kind, at: run.createdAt }).from(run).where(eq(run.id, runId));
  if (found?.kind !== "cycle") return false;
  const [last, [zero]] = await Promise.all([lastComparison(found.siteId, runId), db.select({ at: run.createdAt }).from(run).where(and(eq(run.siteId, found.siteId), eq(run.kind, "point_zero"), lt(run.createdAt, found.at))).orderBy(asc(run.createdAt)).limit(1)]);
  const since = last?.at ?? zero?.at;
  // Plans are made for an hour of a day, so a month of 28 days may lack some minutes.
  return !!since && found.at.getTime() - since.getTime() >= COMPARED_EVERY * DAY - DAY / 2;
}

/** Of which firms this comparison could say something, and of which part of them. */
export async function comparedIn(runId: string): Promise<{ firmId: string; from: string | null; parts: ComparedPart[] }[]> {
  const rows = await db.select({ firmId: siteProbe.firmId, facts: siteProbe.facts }).from(siteProbe).where(and(eq(siteProbe.runId, runId), eq(siteProbe.kind, "firm"), like(siteProbe.address, `${CHANGES} %`)));
  return rows.flatMap(({ firmId, facts }) => (firmId ? [{ firmId, from: (facts as FirmChanges).from, parts: (facts as FirmChanges).parts }] : []));
}

export type RivalChange = Change & { runId: string; from: string | null; to: string; firms: string[] };
/** The changes that were found between two moments, with the names of their firms, the newest first. */
export async function rivalChanges(siteId: string, from: Date, to: Date): Promise<RivalChange[]> {
  const [rows, firms] = await Promise.all([
    db.select({ runId: siteProbe.runId, facts: siteProbe.facts }).from(siteProbe).where(and(eq(siteProbe.siteId, siteId), gte(siteProbe.at, from), lte(siteProbe.at, to), or(and(eq(siteProbe.kind, "firm"), like(siteProbe.address, `${CHANGES} %`)), and(eq(siteProbe.kind, "web"), eq(siteProbe.address, CHANGES))))).orderBy(desc(siteProbe.at), asc(siteProbe.address)),
    db.select({ id: firm.id, name: firm.name }).from(firm).where(eq(firm.siteId, siteId)),
  ]);
  const names = new Map(firms.map(({ id, name }) => [id, name]));
  return rows.flatMap(({ runId, facts }) => {
    const { from: since, to: until, changes } = facts as FirmChanges;
    return changes.map((one) => ({ ...one, runId, from: since, to: until, firms: one.firmIds.flatMap((id) => names.get(id) ?? []) }));
  });
}
