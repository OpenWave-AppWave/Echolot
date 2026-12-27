import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { EmptyState } from "@/components/empty-state";
import { cn } from "cn";
import { hitClass } from "@/components/ui/control";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { withoutQueryValues } from "@/platform/db/client";
import { Conclusion } from "@/platform/shell/calm";
import { leadingRow, needsPerson, urgency } from "@/platform/runs/flow";
import { lastEventId, type SiteFlow, siteFlows } from "@/platform/runs/flow-data";
import { AddSite } from "./add-site";
import { flowText } from "./flow-text";
import { Live } from "./live";
import { STATE_BADGE } from "./state";

/** What the list says first: how many sites wait for a person, or are not added to the end, or have no data. That collecting works only when that is known of every one of them, and no more than that: what happens on a website is said on its own pages; null while something is under way. */
export function saidOf(flows: { site: Pick<SiteFlow["site"], "confirmedAt" | "pointZero">; rows: SiteFlow["rows"] }[]): { key: "said" | "unfinished" | "noData"; count: number } | { key: "calm" } | null {
  const count = (test: (one: (typeof flows)[number]) => boolean) => flows.filter(test).length;
  const [said, unfinished, noData] = [
    count(({ rows }) => !!needsPerson(rows)),
    count(({ site }) => !site.confirmedAt),
    count(({ site: { confirmedAt, pointZero } }) => !!confirmedAt && pointZero?.status !== "done" && pointZero?.status !== "partial"),
  ];
  if (said) return { key: "said", count: said };
  if (unfinished) return { key: "unfinished", count: unfinished };
  if (noData) return { key: "noData", count: noData };
  return flows.some(({ rows }) => rows.some((row) => row.state === "live" || row.state === "late" || (row.kind !== "plan" && row.state === "waiting"))) ? null : { key: "calm" };
}

/** Every site with one state and one sentence, the one that needs somebody first. */
export async function SitesList() {
  const now = new Date();
  // Before the flow: an event stored in between is told again rather than missed.
  const after = await withoutQueryValues(lastEventId());
  const [t, format, flows] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(siteFlows(undefined, now))]);
  const sorted = flows.toSorted((a, b) => urgency(a.rows) - urgency(b.rows));
  const said = saidOf(flows);
  return (
    <>
      <Live after={after} />
      {said && flows.length > 0 && <Conclusion>{said.key === "calm" ? t("home.calm") : t(`home.${said.key}`, { count: said.count })}</Conclusion>}
      {sorted.length === 0 ? (
        <EmptyState title={t("home.title")} description={t("home.description")} action={<AddSite label={t("addSite.title")} />} />
      ) : (
        // Narrow: a site is one block of two lines, and as a block every part says what it is.
        <Table role="table" aria-label={t("home.list")} className="block @xl:table">
          <TableHeader role="rowgroup" className="hidden @xl:table-header-group">
            <TableRow role="row">
              <TableHead role="columnheader" scope="col">{t("home.site")}</TableHead>
              <TableHead role="columnheader" scope="col">{t("home.now")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody role="rowgroup" className="block @xl:table-row-group">
            {sorted.map(({ site, rows }) => {
              // One sentence only, so the most urgent one; the page of the site also says what runs.
              const row = needsPerson(rows) ?? leadingRow(rows);
              return (
                <TableRow key={site.id} role="row" className="block py-1.5 @xl:table-row">
                  <TableCell role="cell" className="block h-auto align-top whitespace-normal @xl:table-cell">
                    <Link href={`/sites/${site.id}`} className={cn(hitClass, "inline-block font-medium underline-offset-4 [overflow-wrap:anywhere] hover:underline")}>
                      {site.host + site.basePath}
                    </Link>
                    <p className="text-text-secondary">{site.confirmedAt ? site.brand : t("addSite.unfinished")}</p>
                  </TableCell>
                  <TableCell role="cell" className="block h-auto align-top whitespace-normal @xl:table-cell">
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
