import { and, desc, eq } from "drizzle-orm";
import { READING_PROMPT } from "@/platform/db/answer-kinds";
import { db } from "@/platform/db/client";
import { modelCheck } from "@/platform/db/schema";
import type { Model } from "./request";

/** The newest ended check of a model with today's instructions. It decides, also when an earlier one found more agreement. */
export async function latestCheck({ id, canonical }: Pick<Model, "id" | "canonical">) {
  const [row] = await db.select().from(modelCheck).where(and(eq(modelCheck.model, id), eq(modelCheck.canonical, canonical), eq(modelCheck.promptVersion, READING_PROMPT), eq(modelCheck.state, "done"))).orderBy(desc(modelCheck.startedAt)).limit(1);
  return row ?? null;
}
