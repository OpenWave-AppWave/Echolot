import { getTranslations } from "next-intl/server";
import { withoutQueryValues } from "@/platform/db/client";
import type { run } from "@/platform/db/schema";
import { Explain } from "@/platform/shell/explain";
import { registerOfZero } from "../analysis/judged";
import type { zeroStanding } from "../analysis/zero";
import { ReadAnswers } from "./corrections";
import { ReadingEstimate } from "./estimate";

/** Says that comparisons wait for a new reading of point zero, or that answers of it are missing, and lets a person start it. */
export async function ReadZero({ siteId, zero, standing: { state, done, total } }: { siteId: string; zero: typeof run.$inferSelect; standing: Awaited<ReturnType<typeof zeroStanding>> }) {
  const [t, { hasListing }] = await Promise.all([getTranslations("analysis.zero"), withoutQueryValues(registerOfZero(siteId, zero))]);
  return (
    <>
      <div className="grid gap-1" data-testid="zero-waits">
        <p>{t(state === "due" ? "due" : "partial")}</p>
        <Explain label={t("why")}><p>{state === "due" ? t("waits", { done, total }) : t("missing", { count: total - done, total })} {!hasListing && t("noListing")}</p></Explain>
      </div>
      <ReadAnswers siteId={siteId} zero estimate={<ReadingEstimate siteId={siteId} kind="analysis" zero />} />
    </>
  );
}
