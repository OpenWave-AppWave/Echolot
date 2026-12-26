import type { Metadata } from "next";
import { choiceOf, TaskPage, taskTitle } from "@/features/score-report";
import { FactChoice } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";
import { Header } from "../../header";
import { nextStepOf } from "../../next";
import { SitePage } from "../../site-page";

type Props = { params: Promise<{ id: string; taskId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  await requireMember();
  const { id, taskId } = await params;
  return { title: await taskTitle(id, taskId) };
}

export default async function SiteTaskPage({ params, searchParams }: Props) {
  await requireMember();
  const { id, taskId } = await params;
  // A correction may have changed what the task says.
  const next = await nextStepOf(id);
  const [choice, search] = await Promise.all([choiceOf(id, taskId), searchParams]);
  return (
    <>
      <Header id={id} />
      <TaskPage siteId={id} taskId={taskId} nextStep={next} search={search} choose={choice && <FactChoice siteId={id} taskId={taskId} choice={choice} />} />
      <SitePage id={id} search={search} here={`/sites/${id}/tasks/${taskId}`} />
    </>
  );
}
