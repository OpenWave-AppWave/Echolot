import type { RunEventType } from "@/platform/db/schema";

/**
 * Who reacts to which stored event, all in this one file, so that the wiring of the app can be read in one place. Empty
 * until the first feature reacts to something: it adds its line here and the loop that calls it.
 */
export const REACTIONS: Partial<Record<RunEventType, never>> = {};
