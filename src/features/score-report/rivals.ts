import { and, desc, eq, isNull } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { type AcrossChanges, type Change, type ChangeKind, CHANGES, type RivalChange, rivalChanges } from "@/platform/db/rivals";
import { firm, siteProbe, task, type TopicState } from "@/platform/db/schema";
import type { RivalCode } from "./matters";

// Reasons that come from what competitors changed. They are found again at every scoring from the stored comparisons, so that
// one leaves as soon as it is not true. Nothing of a competitor stands in them: no word, no number and no address.

const CODES: Partial<Record<ChangeKind, RivalCode>> = { new_page: "rival_text", price: "rival_price", term: "rival_term", reviews: "rivals_reviews_faster" };
const codeOf = ({ kind, consequence }: Pick<Change, "kind" | "consequence">) => (consequence === "topic" || consequence === "our_page" || consequence === "listing" ? CODES[kind] : undefined);

export type RivalsKnown = { changes: Pick<RivalChange, "kind" | "consequence" | "topicId" | "firmIds" | "to">[]; /** The newest first. */ comparisons: Pick<AcrossChanges, "to" | "have" | "reviews" | "reviewsOf">[]; /** Those on the list now. */ firmIds: string[] };
/** `topicId` null: it is about the listing. `firms`: how many of them. */
export type RivalReason = { code: RivalCode; topicId: string | null; question: string | null; firmIds: string[]; firms: number; at: Date };

/** What was found by the comparisons up to a moment. */
export async function rivalsKnown(siteId: string, until: Date): Promise<RivalsKnown> {
  const [changes, stored, firms] = await Promise.all([
    rivalChanges(siteId, new Date(0), new Date()),
    db.select({ facts: siteProbe.facts }).from(siteProbe).where(and(eq(siteProbe.siteId, siteId), eq(siteProbe.kind, "web"), eq(siteProbe.address, CHANGES))).orderBy(desc(siteProbe.at)),
    db.select({ id: firm.id }).from(firm).where(and(eq(firm.siteId, siteId), isNull(firm.until))),
  ]);
  const isBy = ({ to }: { to: string }) => new Date(to) <= until;
  return { changes: changes.filter(isBy), comparisons: stored.map(({ facts }) => facts as AcrossChanges).filter(isBy), firmIds: firms.map(({ id }) => id) };
}

/** The reasons that still stand. `topics`: the questions of the working list; a state that is null is not known, and takes no reason away. */
export function rivalReasons({ changes, comparisons, firmIds }: RivalsKnown, topics: ReadonlyMap<string, { question: string; state: TopicState | null }>): RivalReason[] {
  const found = Map.groupBy(changes.flatMap((one) => {
    const code = codeOf(one);
    const ids = one.firmIds.filter((id) => firmIds.includes(id));
    return code && code !== "rivals_reviews_faster" && one.topicId && topics.has(one.topicId) && ids.length ? [{ code, topicId: one.topicId, ids, to: one.to }] : [];
  }), ({ code, topicId }) => `${code} ${topicId}`);
  const holds = (code: RivalCode, topicId: string) => {
    if (code === "rival_text") return topics.get(topicId)!.state !== "yes";
    const part = code === "rival_price" ? "price" : "term";
    return comparisons.find(({ have }) => have[topicId]?.[part] != null)?.have[topicId][part] !== true;
  };
  const reasons = [...found.values()].filter(([{ code, topicId }]) => holds(code, topicId)).map((of): RivalReason => {
    const ids = [...new Set(of.flatMap((one) => one.ids))];
    return { code: of[0].code, topicId: of[0].topicId, question: topics.get(of[0].topicId)!.question, firmIds: ids, firms: ids.length, at: new Date(of.map(({ to }) => to).sort().at(-1)!) };
  });
  const reviews = comparisons.find((one) => one.reviews !== "unknown");
  return firmIds.length && reviews?.reviews === "faster" ? [...reasons, { code: "rivals_reviews_faster", topicId: null, question: null, firmIds: [], firms: reviews.reviewsOf, at: new Date(reviews.to) }] : reasons;
}

/** Finds the task in the queue that a change is a reason of. Null: none, or not any more. */
export async function rivalTasks(siteId: string): Promise<(change: Pick<Change, "kind" | "consequence" | "topicId">) => { id: string; state: typeof task.$inferSelect.state } | null> {
  const tasks = await db.select({ id: task.id, state: task.state, reasons: task.reasons }).from(task).where(and(eq(task.siteId, siteId), isNull(task.goneAt)));
  return (change) => {
    const code = codeOf(change);
    const found = code && tasks.find(({ reasons }) => reasons.some((one) => one.code === code && (!change.topicId || (one.details.topicIds as string[]).includes(change.topicId))));
    return found ? { id: found.id, state: found.state } : null;
  };
}
