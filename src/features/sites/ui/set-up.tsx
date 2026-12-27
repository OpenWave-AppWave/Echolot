import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { PageHeader } from "@/components/page-header";
import { withoutQueryValues } from "@/platform/db/client";
import { STEP_NUMBERS, STEPS } from "@/platform/runs/path";
import { RunProgress } from "@/platform/shell/run-progress";
import { SetupSteps } from "@/platform/shell/setup-steps";
import { profileOf } from "../recognition/profile";
import { AddSiteForm } from "./add-site-form";
import { RecogniseAgain } from "./recognise-again";
import { sitePage } from "./site-parts";
import { ProfilePanel, ReadingPanel } from "./site-profile";

const column = "grid w-full max-w-work min-w-0 gap-6";

/** The first step of a new site: its address. */
export async function SetUp() {
  const t = await getTranslations("addSite");
  return (
    <div className={column}>
      <PageHeader title={t("title")} description={t("step", { number: STEP_NUMBERS.address, of: STEPS })} />
      <SetupSteps setup={{ isConfirmed: false, data: null, hasQuestions: false }} />
      <AddSiteForm />
    </div>
  );
}

/** The second one: what was read, to be corrected and saved. Once saved the way goes on, and later changes are made in the settings. */
export async function ProfileStep({ id, nextStep }: { id: string; nextStep: ReactNode }) {
  const { site, words } = await sitePage(id);
  const { t } = words;
  if (site.confirmedAt)
    return (
      <div className={column}>
        <p className="max-w-[56ch] text-sm">{t.rich("addSite.saved", { link: (text) => <Link href={`/sites/${id}/settings`} className="underline underline-offset-4">{text}</Link> })}</p>
        {nextStep}
      </div>
    );
  const profile = await withoutQueryValues(profileOf(id));
  if (!profile) notFound();
  const status = profile.run?.status;
  const reads = status === "queued" || status === "running";
  return (
    <div className={column}>
      <p className="max-w-[56ch] text-sm" data-testid="step">{t(reads ? "addSite.stepReading" : "addSite.stepConfirm", { number: STEP_NUMBERS.site, of: STEPS })}</p>
      {reads && <RunProgress steps={profile.steps} starting={t("addSite.starting")} expect={t("addSite.expect")} />}
      {!profile.run && <div><RecogniseAgain siteId={id} first /></div>}
      {!reads && <ReadingPanel profile={profile} words={words} folded />}
      <ProfilePanel profile={profile} words={words} ready={!reads} />
    </div>
  );
}
