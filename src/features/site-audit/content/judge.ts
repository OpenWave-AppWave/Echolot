import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { finding } from "@/platform/db/schema";
import { type StepDefinition, StepError } from "@/platform/runs/steps";
import { CITATION_CODES, CONTENT_SETTLED_BY, type ContentCode, UNDERSTANDING_CODES } from "../codes";
import { findingsOf } from "../steps";
import { citationChecks, understandingChecks } from "./checks";
import { contentOfRun } from "./material";

const STAGES = { understanding: { stage: 4, codes: UNDERSTANDING_CODES, checksOf: understandingChecks }, citation: { stage: 5, codes: CITATION_CODES, checksOf: citationChecks } } as const;

/** The findings of one of the two stages from what the run stored, in place of those it had. */
export async function judgedContent(part: keyof typeof STAGES, siteId: string, runId: string) {
  const found = await contentOfRun(siteId, runId);
  if (!found) throw new StepError("final", "site_not_read");
  const { stage, codes, checksOf } = STAGES[part];
  const rows = findingsOf({ siteId, runId }, { stage, checks: checksOf(found.content), proofs: found.proofs, pageIdOf: (address) => found.pageIds.get(address), openedBy: () => "logs", settledBy: (code) => CONTENT_SETTLED_BY[code as ContentCode], inputs: ["questions_unanswered", "numbers_unregistered"] });
  return async (tx: Pick<typeof db, "delete" | "insert">) => {
    await tx.delete(finding).where(and(eq(finding.runId, runId), eq(finding.stage, stage), inArray(finding.code, [...codes])));
    if (rows.length) await tx.insert(finding).values(rows);
  };
}

/** Judges with what is there: a walk through the website that was refused or lost leaves its own checks open and holds nothing back. */
export const judgeContent: StepDefinition = {
  key: "judge_content",
  needs: ["read_content", "propose_cards", "find_answers", "measure_pages", "take_pictures", "crawl_site"],
  units: () => Object.keys(STAGES),
  run: (part, { siteId, runId }) => judgedContent(part as keyof typeof STAGES, siteId, runId),
};
