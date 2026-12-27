import { notFound } from "next/navigation";
import { cache } from "react";
import { z } from "zod";
import { estimateFor } from "@/features/answers";
import { roundOf, roundStep } from "@/features/cycles";
import { nextTask, StartAudit } from "@/features/score-report";
import { freshen } from "@/features/score-report/server";
import { SiteNextStep } from "@/features/sites";
import { lastRegister } from "@/features/sites/server";
import { withoutQueryValues } from "@/platform/db/client";
import { roundDeps } from "./round-deps";

/** The newest round, read once per request: what stands on a page follows it. After `nextOf`, which counts a correction in. */
export const roundNow = cache((siteId: string) => withoutQueryValues(roundOf(siteId, undefined, roundDeps)));

/** The first thing to do now, where the round stands, or that there is nothing, after a correction by a member was counted in. Every page of a site names the same one, and the menu counts after it. */
export const nextOf = cache(async (siteId: string) => {
  if (!z.uuid().safeParse(siteId).success) notFound();
  await withoutQueryValues(freshen(siteId, { registerOf: lastRegister }));
  const round = await roundNow(siteId);
  return round && round.state !== "doing" ? roundStep(siteId, round) : nextTask(siteId, round);
});

/** The next step on a page that another feature fills. `quiet`: a link, beside an action of the page itself. */
export const nextStepOf = async (siteId: string, quiet = false) => <SiteNextStep id={siteId} task={await nextOf(siteId)} quiet={quiet} start={<StartAudit siteId={siteId} estimate={estimateFor({ siteId, kind: "point_zero" })} />} />;
