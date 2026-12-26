import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { BingCard, Submissions } from "@/features/bing";
import { LogsCard } from "@/features/bot-logs";
import { GoogleCard, OwnerLink, PanelSettings } from "@/features/google";
import { withoutQueryValues } from "@/platform/db/client";
import { requireMember } from "@/platform/auth/session";
import { Closed } from "@/platform/shell/explain";
import { siteFlows } from "@/platform/runs/flow-data";
import { nextStep } from "@/platform/runs/path";
import { Header, titled } from "../header";
import { nextStepOf } from "../next";

export const generateMetadata = titled("site.tabs.connections");

/** The sources of a site; for a new one a step of its way, whose card then holds the next step. */
export default async function ConnectDataPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user } = await requireMember();
  const [{ id }, { google, others: asked }, t] = await Promise.all([params, searchParams, getTranslations("addSite")]);
  const [found] = z.uuid().safeParse(id).success ? await withoutQueryValues(siteFlows([id])) : [];
  if (!found) notFound();
  // The page is there, it is only too early for it.
  if (!found.site.confirmedAt) redirect(`/sites/${id}/profile`);
  const { key, number, of } = nextStep({ ...found.site, dataSettled: false });
  const approved = nextStep({ ...found.site, dataSettled: true }).key === "audit";
  const next = approved ? { href: `/sites/${id}`, label: t("seeNext") } : { href: `/sites/${id}/questions`, label: t("questions") };
  const isSetup = !found.site.pointZero;
  const isGoogleConnected = ["gsc", "ga4"].every((kind) => found.rows.some((row) => row.kind === "source" && row.source === kind && row.state === "done"));
  const others = (
    <>
      <BingCard siteId={id} admin={user.role === "admin"} />
      <LogsCard siteId={id} admin={user.role === "admin"} />
      <Submissions siteId={id} admin={user.role === "admin"} />
      <OwnerLink siteId={id} admin={user.role === "admin"} />
      <PanelSettings siteId={id} />
    </>
  );
  return (
    <>
      <Header id={id} title="site.tabs.connections" />
      <div className="grid w-full max-w-work min-w-0 gap-6">
        {!isSetup && (await nextStepOf(id, true))}
        <GoogleCard siteId={id} admin={user.role === "admin"} step={isSetup ? { said: key === "data" ? t("stepData", { number, of }) : null, next, approved } : undefined} outcome={google === "denied" || google === "failed" ? google : undefined} />
        {/* The owner's link is one of the ways through this step, so it is named outside what is closed. */}
        {isSetup && !isGoogleConnected && <OwnerLink siteId={id} admin={user.role === "admin"} pointTo={`/sites/${id}/connect?others=open#others`} />}
        {/* For a new site only Google is the step. */}
        {isSetup ? <Closed title={t("otherSources")} id="others" open={asked === "open"}>{others}</Closed> : others}
      </div>
    </>
  );
}
