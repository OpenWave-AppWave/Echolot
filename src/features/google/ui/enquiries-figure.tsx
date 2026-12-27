import { getTranslations } from "next-intl/server";
import { withoutQueryValues } from "@/platform/db/client";
import { NumberLink, NumberRow } from "@/platform/shell/calm";
import { analyticsTraffic } from "../traffic";
import { dayText, figureHref, words } from "./figures";

/** The enquiries of the 28 days for the table that explains the numbers of the overview, the same window as in the sheet the figure opens. Nothing when they are not counted. */
export async function EnquiriesRow({ siteId, hasPrevious }: { siteId: string; hasPrevious: boolean }) {
  const data = await withoutQueryValues(analyticsTraffic(siteId));
  if (!data || data.enquiries.now === null) return null;
  const [w, t] = await Promise.all([words(), getTranslations()]);
  const { now, before } = data.enquiries;
  // The same name as in its sheet.
  const label = t("metrics.enquiries.name");
  return (
    // It is held against the 28 days before, which stand in its line, and not against a measurement.
    <NumberRow
      id="row-enquiries"
      label={label}
      notes={<span className="block text-xs text-muted-foreground">{before === null ? w.t("noBefore") : w.t("before", { value: w.t("unit.enquiries", { count: before }) })} {w.t("until", { when: dayText(data.to, w) })}</span>}
      now={<NumberLink metric="enquiries" href={figureHref(siteId, "enquiries")} label={label} value={w.t("unit.enquiries", { count: now })} />}
      zero={null}
      previous={null}
      hasPrevious={hasPrevious}
    />
  );
}
