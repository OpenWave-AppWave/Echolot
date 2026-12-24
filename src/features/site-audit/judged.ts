import type { BusinessType } from "@/platform/db/schema";
import { type Check, checksOf, type Material, type StageVerdict, verdictOf } from "./checks";
import { materialOf } from "./material";
import type { AuditCode, CandidateCode, CitationCode, IndexCode, UnderstandingCode } from "./codes";
import { citationChecks, citationVerdict, lowestCard, offerShows, understandingChecks, understandingVerdict } from "./content/checks";
import { heldNow, type KnownNow } from "./content/held";
import { type Content, contentOfRun } from "./content/material";
import { candidateChecks, candidateVerdict, indexChecks, indexVerdict, nowhereOf, phraseCounts, placesOn } from "./outside/checks";
import { type Outside, outsideOf } from "./outside/material";

export type JudgedStage<Code extends string> = { checks: Check<Code>[]; verdict: StageVerdict; first: Code | null };
/** The five stages of one run, each with its checks, its word and the counts its points need. Null: the run stored nothing for it. */
export type JudgedRun = {
  businessType: BusinessType | null;
  index: JudgedStage<IndexCode> | null;
  candidate: (JudgedStage<CandidateCode> & { phrases: ReturnType<typeof phraseCounts>; nowhere: ReturnType<typeof nowhereOf> }) | null;
  access: JudgedStage<AuditCode> | null;
  understanding: (JudgedStage<UnderstandingCode> & { card: ReturnType<typeof lowestCard> }) | null;
  citation: (JudgedStage<CitationCode> & { offer: ReturnType<typeof offerShows> }) | null;
};

/** `businessType`: the one the result is computed with, which an older run may have had otherwise. */
export function judgedOf({ material, outside: found, content }: { material: Material | null; outside: Outside | null; content: Content | null }, businessType: BusinessType | null): JudgedRun {
  const outside = found && { ...found, businessType };
  const [index, candidate] = [outside && indexChecks(outside), outside && candidateChecks(outside)];
  const access = material && checksOf(material);
  const [understanding, citation] = [content && understandingChecks(content), content && citationChecks(content)];
  return {
    businessType,
    index: index && { checks: index, ...indexVerdict(index) },
    candidate: candidate && { checks: candidate, ...candidateVerdict(outside!, candidate), phrases: phraseCounts(placesOn(outside!)), nowhere: nowhereOf(outside!, candidate) },
    access: access && { checks: access, ...verdictOf(material!, access) },
    understanding: understanding && { checks: understanding, ...understandingVerdict(content!, understanding), card: lowestCard(content!) },
    citation: citation && { checks: citation, ...citationVerdict(content!, citation), offer: offerShows(content!) },
  };
}

/** One run judged, also while it is still going: what it has stored so far. `known`: what members have corrected since. */
export async function judgedRun(siteId: string, runId: string, businessType: BusinessType | null, known?: KnownNow) {
  const [material, outside, found] = await Promise.all([materialOf(siteId, runId), outsideOf(siteId, runId), contentOfRun(siteId, runId)]);
  const content = found && { ...found.content, answers: found.content.answers && known ? heldNow(found.content.answers, known) : found.content.answers };
  return { judged: judgedOf({ material: material?.material ?? null, outside: outside?.outside ?? null, content }, businessType), content };
}
