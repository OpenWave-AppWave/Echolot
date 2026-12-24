import type { Metadata } from "next";
import { TaskPage, taskTitle } from "@/features/score-report";
import { SiteNextStep } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";
import { nextOf } from "../../next";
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
  const next = await nextOf(id);
  return (
    <>
      <TaskPage siteId={id} taskId={taskId} nextStep={<SiteNextStep id={id} task={next} />} />
      <SitePage id={id} search={await searchParams} here={`/sites/${id}/tasks/${taskId}`} />
    </>
  );
}
