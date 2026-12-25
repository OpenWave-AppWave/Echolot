import { withoutQueryValues } from "@/platform/db/client";
import { FigureLink } from "@/platform/shell/figure-sheet";
import { pageVisits } from "../view";
import { wordsOf } from "./words";

/** The line of the bots in the sheet of one page. */
export async function PageBots({ siteId, address }: { siteId: string; address: string }) {
  const visits = await withoutQueryValues(pageVisits(siteId, address));
  const { t, at, period, atLeast, parts } = await wordsOf(visits?.timeZone ?? "UTC");
  return (
    <section className="grid gap-2 text-sm" data-testid="page-bots">
      <h3 className="font-medium">{t("page.title")}</h3>
      {!visits ? (
        <p className="text-text-secondary">{t("page.connect")}</p>
      ) : (
        <>
          <p className="text-text-secondary">{visits.bots.length ? t("page.about", { period: period(visits) }) : t("page.none", { period: period(visits) })}</p>
          {visits.bots.length > 0 && (
            <ul className="grid gap-1">
              {visits.bots.map((one) => {
                const rest = parts({ errors: one.errors, redirects: one.redirects, hungUp: one.hungUp, unanswered: one.unanswered });
                return (
                  <li key={one.bot}>
                    {one.bot}: {one.opened ? atLeast(one.opened) : t(one.unanswered ? "noData" : "notOpened")}. <span className="text-text-secondary">{rest && `${rest}. `}{t("page.last", { when: at(one.last!), status: one.status === null ? t("noData") : String(one.status) })}</span>
                  </li>
                );
              })}
            </ul>
          )}
          <p><FigureLink metric="bot_pages" href={`/sites/${siteId}/traffic?figure=bot_pages`} /></p>
        </>
      )}
    </section>
  );
}
