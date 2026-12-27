import { and, asc, eq, exists, inArray } from "drizzle-orm";
import { db } from "./client";
import { isEnded } from "./ended-run";
import { answer, run } from "./schema";

type Measured = { id: string; at: Date };

/** The measurements that every comparison is made of. `newest`: the last repeated one; null while there is only point zero. `previous`: the repeated one before it; null when that is point zero. Null: no point zero. One that runs or failed is none of them. */
export async function comparedRuns(siteId: string): Promise<{ zero: Measured; newest: Measured | null; previous: Measured | null } | null> {
  const rows = await db
    .select({ id: run.id, kind: run.kind, at: run.createdAt })
    .from(run)
    .where(and(eq(run.siteId, siteId), inArray(run.kind, ["point_zero", "cycle"]), isEnded(), exists(db.select().from(answer).where(eq(answer.runId, run.id)))))
    .orderBy(asc(run.createdAt));
  const of = (kind: "point_zero" | "cycle") => rows.filter((one) => one.kind === kind).map(({ id, at }) => ({ id, at }));
  const [[zero], cycles] = [of("point_zero"), of("cycle")];
  return zero ? { zero, newest: cycles.at(-1) ?? null, previous: cycles.at(-2) ?? null } : null;
}
