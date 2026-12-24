import type { Metadata } from "next";
import { TaskPage, taskTitle } from "@/features/score-report";
import { requireMember } from "@/platform/auth/session";
import { nextOf } from "../../next";

type Props = { params: Promise<{ id: string; taskId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  await requireMember();
  const { id, taskId } = await params;
  return { title: await taskTitle(id, taskId) };
}

export default async function SiteTaskPage({ params }: Props) {
  await requireMember();
  const { id, taskId } = await params;
  // A correction may have changed what the task says.
  await nextOf(id);
  return <TaskPage siteId={id} taskId={taskId} />;
}
