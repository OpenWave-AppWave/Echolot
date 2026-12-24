import { Questions } from "@/features/questions";
import { QuestionMap } from "@/features/score-report";
import { SiteNextStep } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";
import { nextOf } from "../next";
import { SitePage } from "../site-page";

export default async function QuestionsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const [{ id }, search] = await Promise.all([params, searchParams]);
  return (
    <>
      <Questions id={id} search={search} nextStep={<SiteNextStep id={id} task={await nextOf(id)} />} map={(topics) => <QuestionMap id={id} topics={topics} search={search} />} />
      <SitePage id={id} search={search} here={`/sites/${id}/questions`} />
    </>
  );
}
