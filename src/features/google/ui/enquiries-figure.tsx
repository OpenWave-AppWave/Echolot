import { getTranslations } from "next-intl/server";
import { withoutQueryValues } from "@/platform/db/client";
import { analyticsTraffic } from "../traffic";
import { Count, figureHref, words } from "./figures";

/** The enquiries of the 28 days, the same window as in the sheet the figure opens. Nothing when they are not counted. */
export async function EnquiriesFigure({ siteId }: { siteId: string }) {
  const data = await withoutQueryValues(analyticsTraffic(siteId));
  if (!data || data.enquiries.now === null) return null;
  const [w, t] = await Promise.all([words(), getTranslations()]);
  // The same name as in its sheet.
  return <Count size="lg" metric="enquiries" href={figureHref(siteId, "enquiries")} label={t("metrics.enquiries.name")} unit="enquiries" pair={data.enquiries} collected={null} until={data.to} words={w} />;
}
