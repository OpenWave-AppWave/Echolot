import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { finding, run } from "@/platform/db/schema";
import { type StepDefinition, StepError } from "@/platform/runs/steps";
import { CANDIDATE_CODES, INDEX_CODES, OPENED_BY, type OutsideCode, OUTSIDE_SETTLED_BY } from "../codes";
import { findingsOf } from "../steps";
import { candidateChecks, indexChecks } from "./checks";
import { outsideOf } from "./material";
import { lastWithOutside } from "./stage";
import { OUTSIDE_STEPS } from "./steps";

const STAGES = { index: { stage: 1, codes: INDEX_CODES, checksOf: indexChecks }, candidate: { stage: 2, codes: CANDIDATE_CODES, checksOf: candidateChecks } } as const;
type Part = keyof typeof STAGES;

/** The findings of one stage from what the run stored, in place of those it had. */
export async function judgedOutside(part: Part, siteId: string, runId: string) {
  const found = await outsideOf(siteId, runId);
  if (!found) throw new StepError("final", "site_not_read");
  const { stage, codes, checksOf } = STAGES[part];
  const rows = findingsOf({ siteId, runId }, { stage, checks: checksOf(found.outside), proofs: found.proofs, openedBy: (code) => OPENED_BY[code as OutsideCode] ?? "backlinks", settledBy: (code) => OUTSIDE_SETTLED_BY[code as OutsideCode], inputs: ["phrase_gap", "link_places"] });
  return async (tx: Pick<typeof db, "delete" | "insert">) => {
    await tx.delete(finding).where(and(eq(finding.runId, runId), inArray(finding.code, [...codes])));
    if (rows.length) await tx.insert(finding).values(rows);
  };
}

export const judgeOutside: StepDefinition = { key: "judge_outside", needs: OUTSIDE_STEPS, units: () => Object.keys(STAGES), run: (part, { siteId, runId }) => judgedOutside(part as Part, siteId, runId) };

/** After a person said what kind of website a host is, the last finished run is judged anew. Nothing is measured again. */
export async function judgeAgain(siteId: string) {
  const last = await lastWithOutside(siteId);
  if (!last) return;
  // Each reads what stands there now only after the one before has written. In this process they wait in line, so that they
  // never hold every connection while each needs one more.
  const mine = line.then(() =>
    db.transaction(async (tx) => {
      await tx.select({ id: run.id }).from(run).where(eq(run.id, last.id)).for("no key update");
      await (await judgedOutside("candidate", siteId, last.id))(tx);
    }),
  );
  line = mine.catch(() => {});
  await mine;
}
let line: Promise<unknown> = Promise.resolve();
