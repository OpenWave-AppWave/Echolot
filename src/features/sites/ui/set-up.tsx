import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { TideProgress } from "@/components/tide-progress";
import { withoutQueryValues } from "@/platform/db/client";
import { nextStep } from "@/platform/runs/path";
import { profileOf } from "../recognition/profile";
import { AddSiteForm } from "./add-site-form";
import type { Words } from "./flow-text";
import { Live } from "./live";
import { NextStep } from "./next-step";
import { RecogniseAgain } from "./recognise-again";
import { sitePage } from "./site-parts";
import { ProfilePanel, ReadingPanel } from "./site-profile";
import { SiteStatus } from "./site-status";

const page = "grid w-full max-w-work min-w-0 gap-6 [&:has([data-disconnected])_.animate-live]:animate-none";

/** The way of a new site, one step at a time. Without a site it asks for the address; with one it opens the first unfinished step. */
export async function SetUp({ id }: { id?: string }) {
  if (!id) {
    const t = await getTranslations("addSite");
    return (
      <div className={page}>
        <PageHeader title={t("title")} description={t("step", { number: 1, of: 4 })} />
        <AddSiteForm />
      </div>
    );
  }
  const { site, words, after } = await sitePage(id);
  const { t } = words;
  const profile = await withoutQueryValues(profileOf(id));
  if (!profile) notFound();
  const { key, number, of } = nextStep(site);
  const name = <span className="[overflow-wrap:anywhere]">{site.host + site.basePath}</span>;
  if (key !== "site")
    return (
      <div className={page}>
        <PageHeader title={name} description={t("addSite.saved")} />
        <Live siteId={site.id} timeZone={site.timeZone} after={after} />
        <SiteStatus id={id} />
        <NextStep site={site} t={t} />
      </div>
    );
  const status = profile.run?.status;
  const reads = status === "queued" || status === "running";
  return (
    <div className={page}>
      <PageHeader title={name} description={t(reads ? "addSite.stepReading" : "addSite.stepConfirm", { number, of })} />
      <Live siteId={site.id} timeZone={site.timeZone} after={after} />
      <SiteStatus id={id} />
      {reads && <Reading steps={profile.steps} t={t} />}
      {!profile.run && <div><RecogniseAgain siteId={id} first /></div>}
      {!reads && <ReadingPanel profile={profile} words={words} />}
      <ProfilePanel profile={profile} words={words} ready={!reads} />
    </div>
  );
}

/** What is read now, with its real counts. */
function Reading({ steps, t }: { steps: NonNullable<Awaited<ReturnType<typeof profileOf>>>["steps"]; t: Words["t"] }) {
  const now = steps.find(({ status }) => status === "running" || status === "waiting") ?? steps.find(({ status }) => status === "queued");
  const label = (key: string) => t(`runs.steps.${key as "read_home"}`, { platform: "" });
  return (
    <TideProgress
      label={now ? label(now.key) : t("addSite.starting")}
      value={now?.total ? now.done : undefined}
      of={now?.total ?? undefined}
      stages={steps.map(({ key }) => ({ key, label: label(key) }))}
      current={now?.key}
      expect={t("addSite.expect")}
    />
  );
}
