import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { withoutQueryValues } from "@/platform/db/client";
import { code } from "@/platform/db/question-kinds";
import { reportOf } from "../analysis/judged";
import { cites, sideOf } from "../analysis/outcome";
import { lastAnswered } from "../analysis/versions";
import { siteNow } from "../reports";

/** The part of a page's sheet about assistants: which answers of the last measurement name the page as a source, of how many. */
export async function PageCitations({ siteId, isPage }: { siteId: string; isPage: (address: string) => boolean }) {
  const [t, format, site, last] = await Promise.all([getTranslations(), getFormatter(), siteNow(siteId), withoutQueryValues(lastAnswered(siteId))]);
  const report = last && (await withoutQueryValues(reportOf(siteId, last.id)));
  // The same answers as in the figure about the whole website: who refused to answer had no occasion to name a source.
  const rows = (report?.answers ?? []).filter(({ basis, outcome }) => sideOf(basis) === "searched" && outcome.standing !== "refused");
  const citing = rows.filter((one) => cites(one, isPage));
  const found = rows.filter((one) => !citing.includes(one) && one.sources.some(({ url }) => isPage(url)));
  return (
    <section className="grid gap-2 text-sm" data-testid="page-citations">
      <h3 className="font-medium">{t("metrics.page_cited.name")}</h3>
      {last && <p className="text-xs text-muted-foreground">{t("questions.asOf", { when: format.dateTime(last.at, { dateStyle: "long", timeZone: site!.timeZone }) })} {t("metrics.page_cited.what")}</p>}
      {!rows.length ? (
        <p className="text-text-secondary">{t(last ? "page.noneSearched" : "page.new")}</p>
      ) : (
        <>
          <p>{t("page.citedIn", { hits: citing.length, of: rows.length })}</p>
          {found.length > 0 && <p>{t("metrics.page_found.name")}: {format.number(found.length)}<span className="block text-xs text-muted-foreground">{t("metrics.page_found.what")}</span></p>}
          {citing.length > 0 && (
            <ul className="grid gap-1.5">
              {citing.map((one) => (
                <li key={one.id}>
                  <Link href={`/sites/${siteId}/ai/answers?answer=${one.id}`} className="underline underline-offset-4 [overflow-wrap:anywhere]">{t(`answers.platform.${one.platform}`)}: {code(one.position)} <span lang={site!.language ?? undefined}>{one.question}</span></Link>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
