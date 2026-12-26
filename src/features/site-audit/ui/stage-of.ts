import { z } from "zod";
import { AUDIT_CODES, CANDIDATE_CODES, CITATION_CODES, INDEX_CODES, UNDERSTANDING_CODES } from "../codes";

export type OpenStage = 1 | 2 | 3 | 4 | 5;
const STAGE = { "1": 1, "2": 2, "3": 3, "4": 4, "5": 5 } as const;
const CODES: Record<OpenStage, readonly string[]> = { 1: INDEX_CODES, 2: CANDIDATE_CODES, 3: AUDIT_CODES, 4: UNDERSTANDING_CODES, 5: CITATION_CODES };
/** What `all` says in the address of each stage. */
const ALL = { index: 1, candidate: 2, "1": 3, understanding: 4, citation: 5, questions: 5 } as const;

const text = z.string().optional().catch(undefined);
/** The address is typed by anybody: what it does not say well is as if it said nothing. */
const SHOWN = z.object({ stage: z.enum(["1", "2", "3", "4", "5"]).optional().catch(undefined), check: text, phrase: text, card: text, all: z.enum(["index", "candidate", "1", "understanding", "citation", "questions"]).optional().catch(undefined) });

/** The stage whose evidence is open. An address without `stage` opens the one its check, phrase, card or list belongs to. */
export function stageOf(search: Record<string, string | string[] | undefined>): OpenStage | null {
  const { stage, check, phrase, card, all } = SHOWN.parse(search);
  if (stage) return STAGE[stage];
  const ofCheck = check && ([1, 2, 3, 4, 5] as const).find((one) => CODES[one].includes(check));
  return ofCheck || (phrase ? 2 : card ? 5 : all ? ALL[all] : null);
}

/** Addresses of the overview that keep its stage open, and the whole list when `all` is given. */
export const stageAddress = (siteId: string, stage: OpenStage, all?: string) => (to: Record<string, string>) => `/sites/${siteId}?${new URLSearchParams({ stage: `${stage}`, ...(all && { all }), ...to })}`;
