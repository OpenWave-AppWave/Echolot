import { TaskList } from "@/features/score-report";
import { requireMember } from "@/platform/auth/session";
import { Header, titled } from "../header";
import { nextStepOf, roundNow } from "../next";

export const generateMetadata = titled("site.tabs.tasks");

export default async function TasksPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const [{ id }, search] = await Promise.all([params, searchParams]);
  // Before the list: a correction may have changed the queue.
  const nextStep = await nextStepOf(id);
  return (
    <>
      <Header id={id} title="site.tabs.tasks" />
      <TaskList siteId={id} search={search} nextStep={nextStep} round={await roundNow(id)} />
    </>
  );
}
