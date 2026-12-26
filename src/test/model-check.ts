import { READING_PROMPT } from "@/platform/db/answer-kinds";
import { db } from "@/platform/db/client";
import { modelCheck } from "@/platform/db/schema";

/** A check of a model that has ended, so that it may be saved for reading. */
export const passedCheck = ({ id: model, canonical }: { id: string; canonical: string }, values: Partial<typeof modelCheck.$inferInsert> = {}) =>
  db.insert(modelCheck).values({ model, canonical, promptVersion: READING_PROMPT, state: "done", enough: true, result: { scores: [], differences: [] }, cost: "0.04", endedAt: new Date(), ...values });
