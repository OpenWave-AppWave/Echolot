import { names } from "@/lib/phrases";
import { isSetAside, type PhraseOrigin } from "@/platform/db/question-kinds";
import { givesAway } from "./rules";
import { scopeByRules } from "./scope";
import { firmNow } from "./firm";
import { knownFirm } from "./topics";

/** Phrases of the provider: nobody asked this firm about them. */
const FOREIGN: PhraseOrigin[] = ["gap", "idea", "related", "suggested", "ranked"];
/** Whether a search phrase starts no new work: the rules of the bank set it aside, or it is somebody's name. */
export type IsAside = (text: string, origin: PhraseOrigin) => boolean;

export async function asideOf(siteId: string): Promise<IsAside> {
  const now = await firmNow(siteId);
  const known = await knownFirm(siteId, now?.language ?? "");
  return (text, origin) =>
    !!names(text, known.brands) || isSetAside(scopeByRules(text, "phrase", known)) ||
    // A name that was only heard of may be a product: what customers themselves typed stays.
    (FOREIGN.includes(origin) && givesAway(text, known.heard, known.services) === "sure");
}
