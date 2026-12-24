import { Analysis } from "@/features/answers";
import { judgeAgainAction } from "@/features/site-audit";
import { SiteNextStep } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";
import { nextOf } from "../next";

export default async function AnalysisPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const [{ id }, search] = await Promise.all([params, searchParams]);
  return <Analysis id={id} search={search} nextStep={<SiteNextStep id={id} task={await nextOf(id)} />} corrected={judgeAgainAction} />;
}
