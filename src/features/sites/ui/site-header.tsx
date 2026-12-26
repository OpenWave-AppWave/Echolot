import type { ReactNode } from "react";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import type { EstimateOf } from "./row-action";
import { sitePage } from "./site-parts";
import { SiteStatus } from "./site-status";

/** The top of a page of a site: what the page shows, of which site, and the sentence of that site. Without a title the page brings its own. */
export async function SiteHeader({ id, title, actions, estimate }: { id: string; title?: string; actions?: ReactNode; estimate: EstimateOf }) {
  const { site } = await sitePage(id);
  const address = <span className="[overflow-wrap:anywhere]">{site.host + site.basePath}</span>;
  return (
    // On paper the report has its own title.
    <div className="contents print:hidden">
      {title ? <PageHeader title={title} description={address} actions={actions} /> : <p className="text-sm text-text-secondary">{address}</p>}
      <SiteStatus id={id} estimate={estimate} />
    </div>
  );
}

/** What point zero left to take away: its report, which saves as PDF, and the brief for an agent. Nothing until it ended. */
export async function ReportActions({ id }: { id: string }) {
  const { site: { pointZero }, words: { t } } = await sitePage(id);
  if (pointZero?.status !== "done" && pointZero?.status !== "partial") return null;
  return (
    <>
      <Link href={`/sites/${id}/runs/${pointZero.id}`} className={buttonVariants({ variant: "secondary" })}>{t("report.open")}</Link>
      <a href={`/api/sites/${id}/runs/${pointZero.id}/brief`} download className={buttonVariants({ variant: "secondary" })}>{t("report.brief")}</a>
    </>
  );
}
