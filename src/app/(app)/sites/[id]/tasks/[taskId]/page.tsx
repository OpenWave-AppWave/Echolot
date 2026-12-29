import type { Metadata } from "next";
import { z } from "zod";
import { Moves, movesOf } from "@/features/cycles";
import { GuideHint, guideFor, offeredFor } from "@/features/guides";
import { choiceOf, TaskPage, taskTitle } from "@/features/score-report";
import { FactChoice } from "@/features/sites";
import { contradictions, registerOf } from "@/features/sites/server";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { factsOfSite, SiteGuide } from "../../guide";
import { Header } from "../../header";
import { nextStepOf, roundNow } from "../../next";
import { articleOfTopic } from "../../questions/articles/of-topic";
import { roundDeps } from "../../round-deps";
import { SitePage } from "../../site-page";

type Props = { params: Promise<{ id: string; taskId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  await requireMember();
  const { id, taskId } = await params;
  return { title: await taskTitle(id, taskId) };
}

export default async function SiteTaskPage({ params, searchParams }: Props) {
  const { user } = await requireMember();
  const { id, taskId } = await params;
  // A correction may have changed what the task says.
  const next = await nextStepOf(id);
  const [choice, search, articles] = await Promise.all([choiceOf(id, taskId), searchParams, articleOfTopic(id)]);
  const [facts, round, move] = await Promise.all([factsOfSite(id), roundNow(id), z.uuid().safeParse(taskId).success ? withoutQueryValues(movesOf(id, taskId, roundDeps)) : null]);
  /** The tutorial the task needs, when it fits this website. */
  const help = (reasons: Parameters<typeof guideFor>[0]) => {
    const guide = facts && guideFor(reasons, facts.platform);
    if (!guide || !offeredFor(facts, user.role === "admin").includes(guide)) return null;
    const who = typeof search.who === "string" ? search.who : null;
    return <GuideHint guide={guide} href={`?${new URLSearchParams({ ...(who && { who }), guide })}`} withCost={false} />;
  };
  return (
    <>
      <Header id={id} />
      <TaskPage siteId={id} taskId={taskId} nextStep={next} search={search} choose={choice && <FactChoice siteId={id} taskId={taskId} choice={choice} />} help={help} article={(topicId) => articles.line(topicId) ?? articles.start(topicId)} moves={move && <Moves siteId={id} move={move} isShort />} movesAbout={move && <Moves siteId={id} move={move} />} ofRound={round?.tasks.flatMap(({ id, closed }) => (closed ? [] : [id]))} register={{ registerOf, contradictions }} />
      <SitePage id={id} search={search} here={`/sites/${id}/tasks/${taskId}`} />
      <SiteGuide id={id} search={search} here={`/sites/${id}/tasks/${taskId}`} />
    </>
  );
}
