import { notFound } from "next/navigation";
import { z } from "zod";
import { Answers, lastMeasured } from "@/features/answers";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { Header, titled } from "../../header";
import { nextStepOf } from "../../next";

export const generateMetadata = titled("site.tabs.answers");

export default async function AnswersPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const [{ id }, search] = await Promise.all([params, searchParams]);
  if (!z.uuid().safeParse(id).success) notFound();
  // Beside a conclusion the next step is a link; before a measurement it is all there is to do.
  const isMeasured = !!(await withoutQueryValues(lastMeasured(id)));
  return (
    <>
      <Header id={id} title="site.tabs.answers" />
      <Answers id={id} search={search} nextStep={await nextStepOf(id, isMeasured)} />
    </>
  );
}
