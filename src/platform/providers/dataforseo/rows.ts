import type { z } from "zod";
import { StepError } from "@/platform/runs/steps";
import type { Answer } from "./calls";

/** The rows of an answer in the shape a reader needs. Text the provider sends is as foreign as the website's own. */
export function rowsOf<T>(answer: Answer, row: z.ZodType<T>): T[] {
  const items = answer.state === "empty" ? [] : ((answer.result[0] as { items?: unknown[] | null } | null)?.items ?? []);
  const rows = items.flatMap((one) => row.safeParse(one).data ?? []);
  // Rows that cannot be read are not "nothing found".
  if (items.length && !rows.length) throw new StepError("unit", "not_understood");
  return rows;
}
