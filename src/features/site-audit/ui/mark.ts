import type { Check } from "../checks";

/** A flaw that counts for much is red; the others and guesses are amber. */
export const markOf = ({ state, strength }: Pick<Check, "state" | "strength">) => (state === "wrong" ? (strength === "strong" ? "danger" : "warning") : state === "maybe" ? "warning" : state === "good" ? "success" : "neutral");
