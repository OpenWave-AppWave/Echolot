import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { z } from "zod";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { BingCard, Submissions } from "@/features/bing";
import { submissionsOf } from "@/features/bing/server";
import { LogsCard } from "@/features/bot-logs";
import { GoogleCard, OwnerLink, PanelSettings } from "@/features/google";
import { GuideHint, type GuideKey, offeredFor } from "@/features/guides";
import { withoutQueryValues } from "@/platform/db/client";
import { requireMember } from "@/platform/auth/session";
import { Conclusion, ShareBar } from "@/platform/shell/calm";
import { Closed } from "@/platform/shell/explain";
import { siteFlows } from "@/platform/runs/flow-data";
import { nextStep } from "@/platform/runs/path";
import { factsOfSite, guideIn, GuideLink, LogHints, SiteGuide, type Search } from "../guide";
import { Header, titled } from "../header";
import { nextStepOf } from "../next";
import { SourceRow } from "./source-row";
import { type Source, sourcesOf } from "./sources";

export const generateMetadata = titled("site.tabs.connections");

const ASKED = z.object({
  open: z.enum(["google", "bing", "logs", "changes", "owner", "panels"]).optional().catch(undefined),
  /** The older way to the logs. */
  others: z.literal("open").optional().catch(undefined),
});
type Row = NonNullable<z.infer<typeof ASKED>["open"]>;
const COLUMNS = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 @xl/main:grid-cols-[minmax(0,13rem)_minmax(0,1fr)_8rem_5rem]";

/** What is told to the search engines of changed pages, as a line of the page. */
async function tellsOf(siteId: string): Promise<Source["state"]> {
  const { bing, indexNow } = await withoutQueryValues(submissionsOf(siteId));
  const [toBing, toAll] = [!!bing.source?.submitSince, !!indexNow?.enabledAt];
  if ((toAll && indexNow?.problem) || (toBing && (bing.state === "needs_attention" || (bing.state === "connected" && !bing.matches)))) return "broken";
  return toAll || (toBing && bing.state === "connected") ? "on" : "off";
}

/** The sources of a site; for a new one a step of its way, whose card then holds the next step. */
export default async function ConnectDataPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Search> }) {
  const { user } = await requireMember();
  const [{ id }, search, all, t] = await Promise.all([params, searchParams, getTranslations(), getTranslations("addSite")]);
  const { google } = search;
  const { open: row, others: isOld } = ASKED.parse(search);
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
  const [facts, sources, tells] = await Promise.all([factsOfSite(id), sourcesOf(id), tellsOf(id)]);
  if (!facts) notFound();
  // While a tutorial is open its control stands there, so the card with the same one is left out.
  const open = guideIn(search);
  /** Closing a tutorial leads back to the open card it was asked for in. */
  const hintIn = (row: Row, guide: GuideKey, withCost: boolean) => <GuideHint guide={guide} href={`?${new URLSearchParams({ open: row, guide })}`} withCost={withCost} />;
  const failed = google === "denied" || google === "failed" ? google : undefined;
  const broken = sources.find(({ state }) => state === "broken")?.kind;
  // One card is open: the one asked for, else the first that needs a person.
  const shown: Row | undefined = row ?? (failed ? "google" : isOld ? "logs" : broken === "gsc" || broken === "ga4" ? "google" : (broken ?? (tells === "broken" ? "changes" : undefined)));
  const isConnected = sources.filter(({ state }) => state === "on").length;
  // Asked for again within the page, a row opens again.
  const drawn = (key: Row, summary: ReactNode, card: ReactNode) => <SourceRow key={`${key} ${row === key}`} id={key} open={shown === key} summary={summary}>{card}</SourceRow>;
  const badge = (state: Source["state"], on: string, off: string) => (state === "off" ? <span className="text-text-secondary">{off}</span> : <Badge variant={state === "on" ? "success" : "danger"}>{state === "on" ? on : all("connections.broken")}</Badge>);
  const line = ({ kind, state, said }: Source) => (
    <div key={kind} className={cn(COLUMNS, "py-2.5 text-sm")} data-testid={`source-${kind}`}>
      <h2 className="font-medium">{all(`connections.name.${kind}`)}</h2>
      <span className="row-start-2 text-text-secondary @xl/main:row-start-auto">{all(`connections.about.${kind}`)}</span>
      <span className="col-start-2 row-start-1 justify-self-end @xl/main:col-start-auto @xl/main:row-start-auto @xl/main:justify-self-start">
        {badge(state, all("connections.on"), said === "skipped" ? all("google.states.skipped") : said === "waiting" ? all("botLogs.card.states.waiting") : said === "given" ? all("botLogs.card.given") : all("connections.off"))}
      </span>
      {/* The whole line opens the card. A key of Bing is only an admin's to give, which its card says. */}
      {state !== "on" && (admin || kind !== "bing") && <span className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "justify-self-end group-open/source:invisible")}>{all(state === "broken" ? "connections.fix" : "connections.connect")}</span>}
    </div>
  );
  const lineOf = (kind: Source["kind"]) => line(sources.find((one) => one.kind === kind)!);
  const named = (title: string, state?: ReactNode) => (
    <div className={cn(COLUMNS, "py-2.5 text-sm")}>
      <h3 className="font-medium @xl/main:col-span-2">{title}</h3>
      {state}
    </div>
  );
  // Nothing when there is nothing left to connect with it.
  const owner = await OwnerLink({ siteId: id, admin });
  const googleCard = open !== "search_console" && open !== "analytics" && (
    <GoogleCard siteId={id} admin={admin} step={isSetup ? { said: key === "data" ? t("stepData", { number, of }) : null, next, approved } : undefined} outcome={failed}
      help={(kind, saysUnknown) => hintIn("google", kind === "gsc" ? "search_console" : "analytics", !saysUnknown)} keyHelp={<GuideLink guide="google_client" href="?open=google&guide=google_client" />} />
  );
  const rows = (
    <>
      {drawn("bing", lineOf("bing"), open !== "bing" && <BingCard siteId={id} admin={admin} help={(saysUnknown) => hintIn("bing", "bing", !saysUnknown)} />)}
      {drawn("logs", lineOf("logs"), open !== "logs_server" && open !== "logs_wordpress" && <LogsCard siteId={id} admin={admin} help={<LogHints facts={facts} admin={admin} href={(guide) => `?${new URLSearchParams({ open: "logs", guide })}`} />} />)}
    </>
  );
  const more = (
    <ul aria-label={all("connections.more")} className="border-t border-border">
      {drawn("changes", named(all("submissions.title"), badge(tells, all("submissions.on"), all("submissions.off"))), open !== "indexnow" && <Submissions siteId={id} admin={admin} help={hintIn("changes", "indexnow", true)} />)}
      {owner && drawn("owner", named(all("ownerLink.panel.title")), owner)}
      {drawn("panels", named(all("panels.title")), <PanelSettings siteId={id} except={open === "cloudflare" ? "cloudflare" : undefined} help={offeredFor(facts, admin).includes("cloudflare") && hintIn("panels", "cloudflare", true)} />)}
    </ul>
  );
  return (
    <>
      <Header id={id} title="site.tabs.connections" />
      {isSetup ? (
        <div className="grid w-full max-w-work min-w-0 gap-6">
          {googleCard}
          {/* The owner's link is one of the ways through this step, so it is named outside what is closed. */}
          {!isGoogleConnected && <OwnerLink siteId={id} admin={admin} pointTo={`/sites/${id}/connect?open=owner#owner`} />}
          {/* For a new site only Google is the step. */}
          <Closed title={t("otherSources")} id="others" open={!!isOld || (!!row && row !== "google")}>
            <ul aria-label={all("connections.list")} className="border-t border-border">{rows}</ul>
            {more}
          </Closed>
        </div>
      ) : (
        <div className="grid w-full max-w-work min-w-0 gap-10">
          <div className="grid gap-5">
            <Conclusion>{all("connections.said", { hits: isConnected, of: sources.length })}</Conclusion>
            <ShareBar value={isConnected} of={sources.length} />
            {await nextStepOf(id, true)}
          </div>
          <div className="grid min-w-0 grid-cols-1">
            <div aria-hidden className="hidden border-b border-foreground pr-7 text-xs text-muted-foreground @xl/main:block">
              <div className={cn(COLUMNS, "h-10")}><span>{all("connections.source")}</span><span>{all("connections.gives")}</span><span>{all("connections.state")}</span></div>
            </div>
            <ul aria-label={all("connections.list")} className="border-t border-border @xl/main:border-t-0">
              {drawn("google", <>{lineOf("gsc")}{lineOf("ga4")}</>, googleCard)}
              {rows}
            </ul>
          </div>
          <section className="grid min-w-0 grid-cols-1 gap-3">
            <h2 className="text-base font-medium">{all("connections.more")}</h2>
            {more}
          </section>
        </div>
      )}
      <SiteGuide id={id} search={search} here={`/sites/${id}/connect`} />
    </>
  );
}
