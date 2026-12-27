import { cache } from "react";
import { compare } from "@/features/answers/server";
import { phrasesMoved } from "@/features/search/server";
import type { RoundDeps } from "@/lib/comparison";

/** What rounds and alerts need of the features they may not import. A comparison reads up to three whole measurements, and the menu and the page ask for the same ones: each is made once per request. */
export const roundDeps: RoundDeps = { compare: cache(compare), phrases: phrasesMoved };
