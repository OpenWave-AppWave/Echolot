import { Answers } from "@/features/answers";
import { requireMember } from "@/platform/auth/session";
import { Header, titled } from "../../header";
import { nextStepOf } from "../../next";

export const generateMetadata = titled("site.tabs.answers");

export default async function AnswersPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const [{ id }, search] = await Promise.all([params, searchParams]);
  return (
    <>
      <Header id={id} title="site.tabs.answers" />
      <Answers id={id} search={search} nextStep={await nextStepOf(id)} />
    </>
  );
}
