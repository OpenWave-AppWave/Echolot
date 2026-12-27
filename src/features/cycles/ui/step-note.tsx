import { Explain } from "@/platform/shell/explain";
import type { roundStep } from "./round-words";

/** What stands under the step of a round that waits. */
export function StepNote({ note }: { note: Awaited<ReturnType<typeof roundStep>>["note"] }) {
  if (!note) return null;
  return note.isFolded ? <Explain>{note.text}</Explain> : <p className="max-w-[56ch] text-sm text-text-secondary">{note.text}</p>;
}
