import { getTranslations } from "next-intl/server";
import { withoutQueryValues } from "@/platform/db/client";
import { registerOfZero } from "../analysis/judged";
import type { zeroStanding } from "../analysis/zero";

type Waiting = { siteId: string; standing: Awaited<ReturnType<typeof zeroStanding>> };

/** Why comparisons wait for a new reading of point zero, or which of its answers have none. */
export async function WhyZeroWaits({ siteId, standing: { state, zero, done, total } }: Waiting) {
  const [t, { hasListing }] = await Promise.all([getTranslations("analysis.zero"), withoutQueryValues(registerOfZero(siteId, zero!))]);
  return <p data-testid="zero-why">{state === "due" ? t("waits", { done, total }) : t("missing", { count: total - done, total })} {!hasListing && t("noListing")}</p>;
}
