import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { buttonVariants } from "@/components/ui/button";
import { Analysis, collectedOf, lastMeasured } from "@/features/answers";
import { judgeAgainAction } from "@/features/site-audit";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { Header, titled } from "../header";
import { nextStepOf } from "../next";

export const generateMetadata = titled("site.tabs.ai");

export default async function AnalysisPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const [{ id }, search, t] = await Promise.all([params, searchParams, getTranslations()]);
  if (!z.uuid().safeParse(id).success) notFound();
  const nextStep = await nextStepOf(id);
  const measured = await withoutQueryValues(lastMeasured(id));
  const { collected: done, total } = collectedOf(measured?.platforms ?? []);
  return (
    <>
      <Header id={id} title="site.tabs.ai" actions={measured && <Link href={`/sites/${id}/ai/answers`} className={buttonVariants({ variant: "secondary" })}>{t("answers.link", { done, total })}</Link>} />
      <Analysis id={id} search={search} nextStep={nextStep} corrected={judgeAgainAction} />
    </>
  );
}
