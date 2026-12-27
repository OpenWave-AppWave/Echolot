import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { BingCard, Submissions } from "@/features/bing";
import { LogsCard } from "@/features/bot-logs";
import { GoogleCard, OwnerLink, PanelSettings } from "@/features/google";
import { GuideHint, type GuideKey, offeredFor } from "@/features/guides";
import { withoutQueryValues } from "@/platform/db/client";
import { requireMember } from "@/platform/auth/session";
import { Closed } from "@/platform/shell/explain";
import { siteFlows } from "@/platform/runs/flow-data";
import { nextStep } from "@/platform/runs/path";
import { factsOfSite, guideIn, GuideLink, LogHints, SiteGuide, type Search } from "../guide";
import { Header, titled } from "../header";
import { nextStepOf } from "../next";

export const generateMetadata = titled("site.tabs.connections");

/** The sources of a site; for a new one a step of its way, whose card then holds the next step. */
export default async function ConnectDataPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Search> }) {
  const { user } = await requireMember();
  const [{ id }, search, t] = await Promise.all([params, searchParams, getTranslations("addSite")]);
  const { google, others: asked } = search;
  const [found] = z.uuid().safeParse(id).success ? await withoutQueryValues(siteFlows([id])) : [];
  if (!found) notFound();
  // The page is there, it is only too early for it.
  if (!found.site.confirmedAt) redirect(`/sites/${id}/profile`);
  const { key, number, of } = nextStep({ ...found.site, dataSettled: false });
  const approved = nextStep({ ...found.site, dataSettled: true }).key === "audit";
  const next = approved ? { href: `/sites/${id}`, label: t("seeNext") } : { href: `/sites/${id}/questions`, label: t("questions") };
  const isSetup = !found.site.pointZero;
  const isGoogleConnected = ["gsc", "ga4"].every((kind) => found.rows.some((row) => row.kind === "source" && row.source === kind && row.state === "done"));
  const admin = user.role === "admin";
  const facts = await factsOfSite(id);
  if (!facts) notFound();
  // While a tutorial is open its control stands there, so the card with the same one is left out.
  const open = guideIn(search);
  const href = (guide: GuideKey) => `?guide=${guide}`;
  // For a new site the other sources are closed; closing a tutorial of one of them leaves them open.
  const otherHref = (guide: GuideKey) => `?${new URLSearchParams({ ...(isSetup && { others: "open" }), guide })}`;
  const hint = (guide: GuideKey, to: (guide: GuideKey) => string, withCost: boolean) => <GuideHint guide={guide} href={to(guide)} withCost={withCost} />;
  const others = (
    <>
      {open !== "bing" && <BingCard siteId={id} admin={admin} help={(saysUnknown) => hint("bing", otherHref, !saysUnknown)} />}
      {open !== "logs_server" && open !== "logs_wordpress" && <LogsCard siteId={id} admin={admin} help={<LogHints facts={facts} admin={admin} href={otherHref} />} />}
      {open !== "indexnow" && <Submissions siteId={id} admin={admin} help={hint("indexnow", otherHref, true)} />}
      <OwnerLink siteId={id} admin={admin} />
      <PanelSettings siteId={id} except={open === "cloudflare" ? "cloudflare" : undefined} help={offeredFor(facts, admin).includes("cloudflare") && hint("cloudflare", otherHref, true)} />
    </>
  );
  return (
    <>
      <Header id={id} title="site.tabs.connections" />
      <div className="grid w-full max-w-work min-w-0 gap-6">
        {!isSetup && (await nextStepOf(id, true))}
        {open !== "search_console" && open !== "analytics" && (
          <GoogleCard siteId={id} admin={admin} step={isSetup ? { said: key === "data" ? t("stepData", { number, of }) : null, next, approved } : undefined} outcome={google === "denied" || google === "failed" ? google : undefined}
            help={(kind, saysUnknown) => hint(kind === "gsc" ? "search_console" : "analytics", href, !saysUnknown)} keyHelp={<GuideLink guide="google_client" href={href("google_client")} />} />
        )}
        {/* The owner's link is one of the ways through this step, so it is named outside what is closed. */}
        {isSetup && !isGoogleConnected && <OwnerLink siteId={id} admin={admin} pointTo={`/sites/${id}/connect?others=open#others`} />}
        {/* For a new site only Google is the step. */}
        {isSetup ? <Closed title={t("otherSources")} id="others" open={asked === "open"}>{others}</Closed> : others}
      </div>
      <SiteGuide id={id} search={search} here={`/sites/${id}/connect`} />
    </>
  );
}
