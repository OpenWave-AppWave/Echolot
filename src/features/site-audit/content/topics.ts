import { stands } from "@/lib/text";
import { holdsFact, opensSection } from "./page-reading";
import type { Block } from "./walk";

// Whether a question of the bank is answered, from what the model said of it and what code can check.

/** Short pages leave their room to long ones, so that as few as can be are cut. */
export function shared<One extends { text: string }>(pages: One[], most: number): One[] {
  let [room, waiting] = [most, pages.length];
  for (const { text } of pages.toSorted((a, b) => a.text.length - b.text.length)) {
    if (text.length > room / waiting) break;
    [room, waiting] = [room - text.length, waiting - 1];
  }
  const each = waiting ? Math.floor(room / waiting) : most;
  return pages.map((one) => ({ ...one, text: one.text.slice(0, each) }));
}

type Said = { answered: string; missing: string; quote: string };
type State = { state: "no"; missing: string } | { state: "yes" | "partly"; quote: string; missing: string | null };

/** `at`: the page the model named, with the text it saw. `unsaid`: it would be an absence, and not all text was seen. */
export function stateOf(one: Said, at: { blocks: Block[]; text: string } | undefined, isCut: boolean): State | "unsaid" | null {
  const missing = one.missing.trim();
  if (one.answered === "no") return !missing ? null : isCut ? "unsaid" : { state: "no", missing };
  // A sentence that is not on that page says nothing, neither yes nor no.
  if (!at || !stands(one.quote, at.text)) return null;
  const flaw = !holdsFact(one.quote) ? "no_fact" : !opensSection(at.blocks, one.quote) ? "buried" : null;
  if (one.answered === "yes" && !flaw) return { state: "yes", quote: one.quote.trim(), missing: null };
  if (!flaw && !missing) return null;
  // What is "missing" may stand in the part the model did not see.
  return isCut ? "unsaid" : { state: "partly", quote: one.quote.trim(), missing: missing || flaw };
}
