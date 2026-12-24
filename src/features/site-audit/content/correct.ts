import { and, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/platform/db/client";
import { pageCard, run } from "@/platform/db/schema";
import { judgedContent } from "./judge";
import { READ_CRITERIA } from "./prompt";

export const CORRECTION = z.object({ cardId: z.uuid(), criterion: z.enum(READ_CRITERIA), points: z.union([z.literal(0), z.literal(1), z.literal(2)]).nullable() });

/** Writes the points of a person and judges the run anew from what it stored. False: there is no such card. */
export async function correctCard(siteId: string, by: string, { cardId, criterion, points }: z.infer<typeof CORRECTION>): Promise<boolean> {
  const [card] = await db.select({ runId: pageCard.runId }).from(pageCard).where(and(eq(pageCard.id, cardId), eq(pageCard.siteId, siteId), isNotNull(pageCard.result), isNotNull(pageCard.pageId)));
  if (!card) return false;
  await db.transaction(async (tx) => {
    await tx.select({ id: run.id }).from(run).where(eq(run.id, card.runId)).for("no key update");
    const [{ corrections }] = await tx.select({ corrections: pageCard.corrections }).from(pageCard).where(eq(pageCard.id, cardId));
    await tx.update(pageCard).set({ corrections: [...corrections.filter((one) => one.criterion !== criterion), ...(points === null ? [] : [{ criterion, points, by, at: new Date().toISOString() }])] }).where(eq(pageCard.id, cardId));
  });
  // Each reads what stands there now only after the one before has written: they wait in line, as after a correction of a host.
  const mine = line.then(async () => {
    for (const part of ["understanding", "citation"] as const) {
      const store = await judgedContent(part, siteId, card.runId);
      await db.transaction(store);
    }
  });
  line = mine.catch(() => {});
  await mine;
  return true;
}
let line: Promise<unknown> = Promise.resolve();
