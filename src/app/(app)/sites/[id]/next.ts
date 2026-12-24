import { notFound } from "next/navigation";
import { z } from "zod";
import { nextTask } from "@/features/score-report";
import { freshen } from "@/features/score-report/server";
import { lastRegister } from "@/features/sites/server";
import { withoutQueryValues } from "@/platform/db/client";

/** The first thing to do now, or that there is nothing, after a correction by a member was counted in. Every page of a site names the same one. */
export async function nextOf(siteId: string) {
  if (!z.uuid().safeParse(siteId).success) notFound();
  await withoutQueryValues(freshen(siteId, { registerOf: lastRegister }));
  return nextTask(siteId);
}
