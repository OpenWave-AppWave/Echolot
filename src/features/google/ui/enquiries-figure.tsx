import { getTranslations } from "next-intl/server";
import { TableCell, TableHead, TableRow } from "@/components/ui/table";
import { withoutQueryValues } from "@/platform/db/client";
import { NumberLink } from "@/platform/shell/calm";
import { analyticsTraffic } from "../traffic";
import { dayText, figureHref, words } from "./figures";

/** The enquiries of the 28 days for the table that explains the numbers of the overview, the same window as in the sheet the figure opens. Nothing when they are not counted. */
export async function EnquiriesRow({ siteId }: { siteId: string }) {
  const data = await withoutQueryValues(analyticsTraffic(siteId));
  if (!data || data.enquiries.now === null) return null;
  const [w, t] = await Promise.all([words(), getTranslations()]);
  const { now, before } = data.enquiries;
  // The same name as in its sheet.
  const label = t("metrics.enquiries.name");
  return (
    <TableRow data-testid="row-enquiries">
      <TableHead scope="row" className="h-auto min-w-48 py-2 align-top font-normal whitespace-normal">
        <span className="block text-sm font-medium text-foreground">{label}</span>
        <span className="block text-xs text-muted-foreground">{before === null ? w.t("noBefore") : w.t("before", { value: w.t("unit.enquiries", { count: before }) })} {w.t("until", { when: dayText(data.to, w) })}</span>
      </TableHead>
      <TableCell className="py-2 align-top"><NumberLink metric="enquiries" href={figureHref(siteId, "enquiries")} label={label} value={w.t("unit.enquiries", { count: now })} /></TableCell>
      {/* It is held against the 28 days before and not against a measurement. */}
      <TableCell className="py-2 align-top text-muted-foreground">—</TableCell>
      <TableCell className="py-2 align-top">{before === null ? w.t("noData") : w.t("unit.enquiries", { count: before })}</TableCell>
    </TableRow>
  );
}
