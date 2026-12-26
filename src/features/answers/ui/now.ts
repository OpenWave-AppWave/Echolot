import { cache } from "react";
import { withoutQueryValues } from "@/platform/db/client";
import { type Analysis, analysisOf, type Claim } from "../analysis/page";

/** What the assistants say as of now, put together once per request: the menu counts what the page shows. */
export const analysisNow = cache((siteId: string) => withoutQueryValues(analysisOf(siteId)));

/** Whether a model read any of the answers. Without that there is nothing to count, which is not zero. */
export const isRead = ({ report: { chosen } }: Pick<Analysis, "report">) => !!chosen && chosen.read > chosen.failed;

/** A claim that the register speaks against and nobody has judged yet. */
export const isOpenWrong = ({ decided, verdict }: Claim) => !decided && (verdict === "stale" || verdict === "invented");

/** How many claims the register speaks against and nobody has judged yet. Null: no answer was read. */
export async function openWrong(siteId: string) {
  const data = await analysisNow(siteId);
  return data && isRead(data) ? data.claims.filter(isOpenWrong).length : null;
}
