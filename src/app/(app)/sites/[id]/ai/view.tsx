import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { buttonVariants } from "@/components/ui/button";
import { Analysis, collectedOf, lastMeasured, Names, type View } from "@/features/answers";
import { judgeAgainAction } from "@/features/site-audit";
import { withoutQueryValues } from "@/platform/db/client";
import { Header, titled } from "../header";
import { nextOf, nextStepOf } from "../next";

export const aiTitle = titled("site.tabs.ai");
export type AiProps = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

/** One of the three pages about what the assistants say. The page has checked the member. */
export async function AiView({ view, params, searchParams }: AiProps & { view: View }) {
  const [{ id }, search, t] = await Promise.all([params, searchParams, getTranslations()]);
  if (!z.uuid().safeParse(id).success) notFound();
  const [measured] = await Promise.all([withoutQueryValues(lastMeasured(id)), nextOf(id)]);
  // Beside a conclusion the next step is a link; before a measurement it is all there is to do.
  const nextStep = await nextStepOf(id, !!measured);
  const { collected: done, total } = collectedOf(measured?.platforms ?? []);
  return (
    <>
      <Header id={id} title="site.tabs.ai" actions={measured && <Link href={`/sites/${id}/ai/answers`} className={buttonVariants({ variant: "secondary" })}>{t("answers.link", { done, total })}</Link>} />
      <Analysis id={id} view={view} search={search} nextStep={nextStep} corrected={judgeAgainAction}>
        {view === "said" && <Names id={id} search={search} corrected={judgeAgainAction} />}
      </Analysis>
    </>
  );
}
