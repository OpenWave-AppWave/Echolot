import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { EmptyState } from "@/components/empty-state";
import { cn } from "cn";
import { hitClass } from "@/components/ui/control";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { withoutQueryValues } from "@/platform/db/client";
import { leadingRow, needsPerson, urgency } from "@/platform/runs/flow";
import { lastEventId, siteFlows } from "@/platform/runs/flow-data";
import { AddSite } from "./add-site";
import { flowText } from "./flow-text";
import { Live } from "./live";
import { STATE_BADGE } from "./state";

/** Every site with one state and one sentence, the one that needs somebody first. */
export async function SitesList() {
  const now = new Date();
  // Before the flow: an event stored in between is told again rather than missed.
  const after = await withoutQueryValues(lastEventId());
  const [t, format, flows] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(siteFlows(undefined, now))]);
  const sorted = flows.toSorted((a, b) => urgency(a.rows) - urgency(b.rows));
  return (
    <>
      <Live after={after} />
      {sorted.length === 0 ? (
        <EmptyState title={t("home.title")} description={t("home.description")} action={<AddSite label={t("addSite.title")} />} />
      ) : (
        <Table aria-label={t("home.list")}>
          <TableHeader>
            <TableRow>
              {/* Narrow: half, or the table would break addresses to make room for the sentence. */}
              <TableHead className="w-1/2 @xl/main:w-auto">{t("home.site")}</TableHead>
              <TableHead>{t("home.now")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sorted.map(({ site, rows }) => {
              // One sentence only, so the most urgent one; the page of the site also says what runs.
              const row = needsPerson(rows) ?? leadingRow(rows);
              return (
                <TableRow key={site.id}>
                  <TableCell className="align-top whitespace-normal">
                    <Link href={`/sites/${site.id}`} className={cn(hitClass, "inline-block font-medium underline-offset-4 [overflow-wrap:anywhere] hover:underline")}>
                      {site.host + site.basePath}
                    </Link>
                    <p className="text-text-secondary">{site.confirmedAt ? site.brand : t("addSite.unfinished")}</p>
                  </TableCell>
                  <TableCell className="align-top whitespace-normal">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      {row && <Badge variant={STATE_BADGE[row.state]}>{t(`runs.states.${row.state}`)}</Badge>}
                      <span className="text-text-secondary">{row ? flowText(row, { t, format, now, timeZone: site.timeZone }) : t("runs.nothingPlanned")}</span>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </>
  );
}
