import { getFormatter, getTranslations } from "next-intl/server";
import { Facts } from "@/components/facts";
import { Panel } from "@/components/panel";
import { Badge } from "@/components/ui/badge";
import type { ReactNode } from "react";
import { findLink } from "@/platform/auth/connect-link";
import { withoutQueryValues } from "@/platform/db/client";
import { reasonText } from "@/platform/providers/reasons";
import { bingOf } from "../access";
import { BingForm, DisconnectBing } from "./bing-form";

const BADGE = { connected: "success", not_connected: "neutral", needs_attention: "danger", skipped: "neutral" } as const;
type T = Awaited<ReturnType<typeof getTranslations<never>>>;

/** Where the key is, and what to do when the website is not in Bing yet. */
function KeySteps({ t }: { t: T }) {
  return (
    <div className="grid max-w-[56ch] gap-2 text-sm">
      <p>
        {t.rich("bing.steps", {
          link: (chunks) => (
            <a href="https://www.bing.com/webmasters/" target="_blank" rel="noreferrer" className="underline underline-offset-4">
              {chunks}
            </a>
          ),
        })}
      </p>
      <p className="text-text-secondary">{t("bing.import")}</p>
    </div>
  );
}

/** Bing Webmaster Tools of one site: optional, so it never holds back the next step of a new site. */
export async function BingCard({ siteId, admin, help }: { siteId: string; admin: boolean; /** The way to the tutorial, while Bing is not connected; `saysUnknown`: the card says by itself what is not known. */ help?: (saysUnknown: boolean) => ReactNode }) {
  const [t, format, { source, readAt, state, code, matches }] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(bingOf(siteId))]);
  const isConnected = state === "connected";
  const day = (value: string) => format.dateTime(new Date(`${value}T12:00:00Z`), { dateStyle: "medium", timeZone: "UTC" });
  const said = isConnected
    ? source?.dataUntil ? t("bing.dataUntil", { when: day(source.dataUntil) }) : readAt ? t("bing.noQueries", { when: format.dateTime(readAt, { dateStyle: "medium", timeStyle: "short" }) }) : t("bing.notRead")
    : state === "needs_attention" ? `${t("bing.stopped", { reason: reasonText(t, code) })}${source?.dataUntil ? ` ${t("google.kept")}` : ""}` : source?.dataUntil ? `${t("bing.gone")} ${t("google.kept")}` : t("bing.unknown");
  return (
    <Panel data-testid="bing-card">
      <div className="grid gap-5">
        <p className="max-w-[56ch] text-xs text-muted-foreground">{t("bing.about")}</p>
        <div className="flex flex-wrap items-start gap-x-4 gap-y-2 text-sm">
          <div className="grid min-w-0 flex-1 basis-52 justify-items-start gap-1">
            <Badge variant={BADGE[state]}>{t(`google.states.${state}`)}</Badge>
            <span className="text-text-secondary">{said}{isConnected && source?.confirmedBy === null && ` ${t("bing.byOwner")}`}</span>
          </div>
          {admin && (isConnected || state === "needs_attention") && <DisconnectBing siteId={siteId} />}
        </div>
        {!isConnected && help?.(state !== "needs_attention" && !source?.dataUntil)}
        {isConnected && source && (
          <Facts
            items={[
              { key: "site", label: t("bing.site"), value: <>{source.siteUrl}{!matches && <span className="block text-destructive">{t("bing.mismatch")}</span>}</> },
              { key: "quota", label: t("bing.quota"), value: source.quotaReadAt ? t("bing.quotaLeft", { day: source.quotaDay!, month: source.quotaMonth!, when: format.dateTime(source.quotaReadAt, { dateStyle: "medium", timeStyle: "short" }) }) : t("audit.noData") },
            ]}
          />
        )}
        {!isConnected && (admin ? <><KeySteps t={t} /><BingForm siteId={siteId} variant="secondary" /></> : <p className="text-sm">{t("bing.askAdmin")}</p>)}
      </div>
    </Panel>
  );
}

/** The same field on the page of a connect link, for whoever holds it. `isNext`: nothing else is left to do there. */
export async function BingByLink({ token, isNext }: { token: string; isNext: boolean }) {
  const link = await withoutQueryValues(findLink(token));
  if (link.state !== "open") return null;
  const [t, { state }] = await Promise.all([getTranslations(), withoutQueryValues(bingOf(link.siteId))]);
  const shown = state === "skipped" ? "not_connected" : state;
  return (
    <section className="grid gap-4" data-testid="owner-bing">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <h2 className="font-medium">{t("bing.title")}</h2>
        <Badge variant={BADGE[shown]}>{t(`google.states.${shown}`)}</Badge>
      </div>
      {state === "connected" ? <p className="text-sm text-text-secondary">{t("ownerLink.connected")}</p> : <><p className="text-sm text-text-secondary">{t("bing.owner")}</p><KeySteps t={t} /><BingForm token={token} variant={isNext ? "default" : "secondary"} /></>}
    </section>
  );
}
