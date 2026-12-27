import { compare } from "@/features/answers/server";
import { phrasesMoved } from "@/features/search/server";
import type { RoundDeps } from "@/lib/comparison";

/** What rounds and alerts need of the features they may not import. */
export const roundDeps: RoundDeps = { compare, phrases: phrasesMoved };
