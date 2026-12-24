import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { withoutQueryValues } from "@/platform/db/client";
import { code } from "@/platform/db/question-kinds";
import { reportOf } from "../analysis/judged";
import { sideOf } from "../analysis/outcome";
import { lastMeasuring } from "../analysis/versions";
import { siteNow } from "../reports";

/** The part of a page's sheet about assistants: which answers of the last measurement name the page as a source, of how many. */
export async function PageCitations({ siteId, isPage }: { siteId: string; isPage: (address: string) => boolean }) {
  const [t, format, site, last] = await Promise.all([getTranslations(), getFormatter(), siteNow(siteId), withoutQueryValues(lastMeasuring(siteId))]);
  const report = last && (await withoutQueryValues(reportOf(siteId, last.id)));
  // The same answers as in the figure about the whole website: who refused to answer had no occasion to name a source.
  const rows = (report?.answers ?? []).filter(({ basis, outcome }) => sideOf(basis) === "searched" && outcome.standing !== "refused");
  const citing = rows.filter(({ sources }) => sources.some(({ cited, url }) => cited && isPage(url)));
  const found = rows.filter((one) => !citing.includes(one) && one.sources.some(({ url }) => isPage(url)));
  return (
    <section className="grid gap-2 text-sm" data-testid="page-citations">
      <h3 className="font-medium">{t("page.citations")}</h3>
      {!rows.length ? (
        <p className="text-text-secondary">{t("audit.noData")}</p>
      ) : (
        <>
          <p>{t("page.citedIn", { hits: citing.length, of: rows.length, when: format.dateTime(last!.createdAt, { dateStyle: "long", timeZone: site!.timeZone }) })} {found.length > 0 && t("page.foundIn", { count: found.length })}</p>
          {citing.length > 0 && (
            <ul className="grid gap-1.5">
              {citing.map((one) => (
                <li key={one.id}>
                  <Link href={`/sites/${siteId}/answers?answer=${one.id}`} className="underline underline-offset-4 [overflow-wrap:anywhere]">{t(`answers.platform.${one.platform}`)}: {code(one.position)} <span lang={site!.language ?? undefined}>{one.question}</span></Link>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
