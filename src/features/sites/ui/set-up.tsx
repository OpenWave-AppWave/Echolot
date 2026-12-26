import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { withoutQueryValues } from "@/platform/db/client";
import { nextStep } from "@/platform/runs/path";
import { RunProgress } from "@/platform/shell/run-progress";
import { profileOf } from "../recognition/profile";
import { AddSiteForm } from "./add-site-form";
import { Live } from "./live";
import { NextStep } from "./next-step";
import { RecogniseAgain } from "./recognise-again";
import { sitePage } from "./site-parts";
import { ProfilePanel, ReadingPanel } from "./site-profile";
import { SiteStatus } from "./site-status";

const page = "grid w-full max-w-work min-w-0 gap-6 [&:has([data-disconnected])_.animate-live]:animate-none";

/** No answers are read before the site is confirmed. */
const noEstimate = () => null;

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
        <SiteStatus id={id} estimate={noEstimate} />
        <NextStep site={site} t={t} />
      </div>
    );
  const status = profile.run?.status;
  const reads = status === "queued" || status === "running";
  return (
    <div className={page}>
      <PageHeader title={name} description={t(reads ? "addSite.stepReading" : "addSite.stepConfirm", { number, of })} />
      <Live siteId={site.id} timeZone={site.timeZone} after={after} />
      <SiteStatus id={id} estimate={noEstimate} />
      {reads && <RunProgress steps={profile.steps} starting={t("addSite.starting")} expect={t("addSite.expect")} />}
      {!profile.run && <div><RecogniseAgain siteId={id} first /></div>}
      {!reads && <ReadingPanel profile={profile} words={words} />}
      <ProfilePanel profile={profile} words={words} ready={!reads} />
    </div>
  );
}
