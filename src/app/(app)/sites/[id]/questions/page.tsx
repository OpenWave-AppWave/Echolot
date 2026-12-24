import { Questions } from "@/features/questions";
import { QuestionMap, startAuditAction } from "@/features/score-report";
import { requireMember } from "@/platform/auth/session";
import { nextStepOf } from "../next";
import { SitePage } from "../site-page";

export default async function QuestionsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const [{ id }, search] = await Promise.all([params, searchParams]);
  return (
    <>
      <Questions id={id} search={search} nextStep={await nextStepOf(id)} map={(topics) => <QuestionMap id={id} topics={topics} search={search} />} startAudit={startAuditAction} />
      <SitePage id={id} search={search} here={`/sites/${id}/questions`} />
    </>
  );
}
