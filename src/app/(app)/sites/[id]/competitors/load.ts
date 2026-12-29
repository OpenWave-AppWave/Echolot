import { recommendedByFirm, recommendedRuns } from "@/features/answers/server";
import { competitorsView } from "@/features/competitors";
import { rivalTasks } from "@/features/score-report/server";
import { adsIn, listingNow } from "@/features/site-audit/server";

/** What the page of competitors shows, joined from the features that know it. */
export async function loadCompetitors(siteId: string) {
  const [ai, runs, taskOf] = await Promise.all([recommendedByFirm(siteId), recommendedRuns(siteId), rivalTasks(siteId)]);
  return competitorsView(siteId, { ai, runs, taskOf, adsIn, listingNow });
}
