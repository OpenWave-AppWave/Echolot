import Link from "next/link";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { Panel } from "@/components/panel";
import { buttonVariants } from "@/components/ui/button";
import { withoutQueryValues } from "@/platform/db/client";
import { profileOf } from "../recognition/profile";
import { NextStep, type TaskStep } from "./next-step";
import { RecogniseAgain } from "./recognise-again";
import { RemoveSite } from "./remove-site";
import { sitePage } from "./site-parts";
import { ProfilePanel, ReadingPanel } from "./site-profile";

export async function SiteSettings({ id, task, data }: { id: string; task: TaskStep; /** The connected data of the site; another feature knows it. */ data: ReactNode }) {
  const { site, words, user } = await sitePage(id);
  const { t } = words;
  const profile = await withoutQueryValues(profileOf(id));
  if (!profile) notFound();
  const underWay = ["queued", "running", "waiting"].includes(profile.run?.status ?? "");
  return (
    <div className="grid w-full max-w-work min-w-0 gap-6">
      {site.confirmedAt ? (
        <>
          <NextStep site={site} t={t} task={task} quiet />
          <Panel title={t("site.facts.title")} description={t("site.facts.about", { address: site.displayUrl, timeZone: site.timeZone })}>
            <ProfilePanel profile={profile} words={words} ready />
          </Panel>
          {!underWay && <ReadingPanel profile={profile} words={words} />}
          {data}
          <Panel title={t("register.panel")} description={t("register.panelHelp")}>
            <div className="flex flex-wrap gap-2">
              <Link href={`/sites/${id}/settings/facts`} className={buttonVariants({ variant: "secondary" })}>
                {t("register.open", { count: profile.facts })}
              </Link>
              {!underWay && <RecogniseAgain siteId={id} />}
            </div>
          </Panel>
        </>
      ) : (
        <NextStep site={site} t={t} />
      )}
      <Panel title={t("site.export.title")} description={t("site.export.help")}>
        <a href={`/api/sites/${site.id}/export`} download className={buttonVariants({ variant: "secondary" })}>
          {t("site.export.button")}
        </a>
      </Panel>
      {user.role === "admin" && (
        <Panel title={t("site.remove.title")} description={t("site.remove.help")}>
          <RemoveSite id={site.id} address={site.host + site.basePath} />
        </Panel>
      )}
    </div>
  );
}
