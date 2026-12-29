import { judgeContent } from "./content/judge";
import { measuringSteps } from "./content/measure";
import { type Joined, readingContent } from "./content/steps";

export { judgeOutside } from "./outside/judge";
export { adsIn } from "./outside/kept";
export { linkRows, type LinksNow, linksNow } from "./outside/link-rows";
export { listingNow } from "./outside/listing-now";
export { outsideSteps } from "./outside/steps";
export { isReadOld, readAgain } from "./read-again";
export { AGENTS } from "./agents";
export { aboutUs } from "./content/steps";
export { factsOf, REFUSALS } from "./probe";
export { auditSteps, LOOK, PAGE_BYTES } from "./steps";
/** Stages 4 and 5: what stands on the pages. `after`: the steps that ask and read the answers. */
export const contentSteps = (after: string[], joined: Joined) => [...readingContent(after, joined), ...measuringSteps, judgeContent];
export { AUDIT_CODES, CANDIDATE_CODES, CITATION_CODES, INDEX_CODES, UNDERSTANDING_CODES } from "./codes";
export type { AuditCode, CandidateCode, CitationCode, IndexCode, UnderstandingCode } from "./codes";
export type { Check, StageVerdict } from "./checks";
export type { OnOffer } from "./content/checks";
export { judgedOf, judgedRun, type JudgedRun, type JudgedStage } from "./judged";
export { type Look, type Recheck, recheck } from "./recheck";
export { gateOfRun, type RunGate } from "./gate-now";
export { inBingSince } from "./contradiction";
export { seenBy } from "./sightings";
