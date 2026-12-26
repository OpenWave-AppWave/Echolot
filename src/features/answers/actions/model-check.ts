"use server";

import { sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { fromDrizzle } from "pg-boss";
import { z } from "zod";
import { adminChange, type Result } from "@/platform/auth/access";
import { requireAdmin, signedIn } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { allow } from "@/platform/net/rate-limit";
import { current, listModels } from "@/platform/providers/openrouter";
import { queue } from "@/platform/runs/queue";
import { MODEL_CHECK, startCheck } from "../analysis/model-check";

/** Has the worker compare a model with a person on invented answers. Paid, so an admin starts it only so often. */
export async function startModelCheckAction(id: string): Promise<Result> {
  const session = await requireAdmin();
  if (!allow(`model-check:${session.user.id}`, 5, 60 * 60_000)) return { ok: false, error: "too_many_attempts" };
  const asked = z.string().min(1).max(200).safeParse(id);
  const [{ key }, listed] = await Promise.all([withoutQueryValues(current()), listModels({ now: true })]);
  const model = listed?.find((one) => one.id === asked.data);
  if (!key || !model) return { ok: false, error: "check_not_started" };
  const boss = await queue().catch(() => null);
  if (!(await boss?.getQueue(MODEL_CHECK))) return { ok: false, error: "queue_unavailable" };
  // The check and its job, both or neither.
  const result = await withoutQueryValues(adminChange(signedIn(session), { password: null }, async ({ tx, id: by }) => {
    const check = await startCheck(tx, model, by);
    if (!check) return { ok: false, error: "check_under_way" };
    await boss!.send(MODEL_CHECK, { id: check }, { db: fromDrizzle(tx, sql) });
    return { ok: true };
  }));
  revalidatePath("/", "layout");
  return result;
}
