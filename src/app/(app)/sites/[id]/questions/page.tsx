import { notFound } from "next/navigation";
import { z } from "zod";
import { estimateFor } from "@/features/answers";
import { Questions } from "@/features/questions";
import { QuestionMap, startAuditAction } from "@/features/score-report";
import { topicPlaces } from "@/features/search";
import { requireMember } from "@/platform/auth/session";
import { Header, titled } from "../header";
import { nextOf, nextStepOf } from "../next";
import { SitePage } from "../site-page";
import { articleOfTopic } from "./articles/of-topic";

export const generateMetadata = titled("site.tabs.questions");

export default async function QuestionsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const [{ id }, search] = await Promise.all([params, searchParams]);
  if (!z.uuid().safeParse(id).success) notFound();
  const [google, articles] = await Promise.all([topicPlaces(id), articleOfTopic(id), nextOf(id)]);
  return (
    <>
      <Header id={id} title="site.tabs.questions" />
      <Questions id={id} search={search} nextStep={await nextStepOf(id)} quietStep={await nextStepOf(id, true)} map={(topics, frame) => <QuestionMap id={id} topics={topics} search={search} google={google} articles={articles} frame={frame} />} startAudit={startAuditAction} estimate={estimateFor({ siteId: id, kind: "point_zero", isDraft: true })} />
      <SitePage id={id} search={search} here={`/sites/${id}/questions`} />
    </>
  );
}
