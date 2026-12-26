import { eq } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { runResult } from "@/platform/db/schema";
import type { StepContext } from "./steps";

/** How many items one request asks about together, in the steps and in the estimate of their cost. */
export const AT_ONCE = { topics: 30, domains: 25 } as const;
/** A name of a unit stands in an index, which takes 2,704 bytes. */
const LONGEST_NAME = 2000;

/**
 * Units of up to `size` items that are asked about together, each named by its items: ids or hosts, without a space. What
 * the step has stored keeps its name and only the rest is put together, so an item that comes or goes meanwhile moves
 * nothing that is done.
 */
export async function joinedUnits({ runStepId }: Pick<StepContext, "runStepId">, items: string[], size: number): Promise<string[]> {
  const stored = (await db.select({ unit: runResult.unit }).from(runResult).where(eq(runResult.runStepId, runStepId))).map(({ unit }) => unit);
  const done = new Set(stored.flatMap(itemsOf));
  const joined: string[][] = [];
  for (const item of items.filter((one) => !done.has(one))) {
    const last = joined.at(-1);
    if (last && last.length < size && [...last, item].join(" ").length <= LONGEST_NAME) last.push(item);
    else joined.push([item]);
  }
  return [...stored, ...joined.map((one) => one.join(" "))];
}
export const itemsOf = (unit: string) => unit.split(" ");
