import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { BingCard, Submissions } from "@/features/bing";
import { LogsCard } from "@/features/bot-logs";
import { GoogleCard, OwnerLink, PanelSettings } from "@/features/google";
import { withoutQueryValues } from "@/platform/db/client";
import { requireMember } from "@/platform/auth/session";
import { siteFlows } from "@/platform/runs/flow-data";
import { nextStep } from "@/platform/runs/path";

/** Step 2 of the way of a new site. */
export default async function ConnectDataPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user } = await requireMember();
  const [{ id }, { google }, t] = await Promise.all([params, searchParams, getTranslations("addSite")]);
  const [found] = z.uuid().safeParse(id).success ? await withoutQueryValues(siteFlows([id])) : [];
  if (!found?.site.confirmedAt) notFound();
  const { key, number, of } = nextStep({ ...found.site, dataSettled: false });
  const approved = nextStep({ ...found.site, dataSettled: true }).key === "audit";
  const next = approved ? { href: `/sites/${id}`, label: t("seeNext") } : { href: `/sites/${id}/questions`, label: t("questions") };
  return (
    <div className="grid w-full max-w-work min-w-0 gap-6">
      <GoogleCard siteId={id} admin={user.role === "admin"} step={{ said: key === "data" ? t("stepData", { number, of }) : null, next, approved }} outcome={google === "denied" || google === "failed" ? google : undefined} />
      <BingCard siteId={id} admin={user.role === "admin"} />
      <LogsCard siteId={id} admin={user.role === "admin"} />
      <Submissions siteId={id} admin={user.role === "admin"} />
      <OwnerLink siteId={id} admin={user.role === "admin"} />
      {/* Not while the step is the next one: it has one thing to do. */}
      {key !== "data" && <PanelSettings siteId={id} />}
    </div>
  );
}
