import { Names } from "@/features/answers";
import { judgeAgainAction } from "@/features/site-audit";
import { requireMember } from "@/platform/auth/session";
import { Header, titled } from "../../header";
import { nextStepOf } from "../../next";

export const generateMetadata = titled("analysis.names");

export default async function NamesPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const [{ id }, search] = await Promise.all([params, searchParams]);
  return (
    <>
      <Header id={id} title="analysis.names" />
      <Names id={id} search={search} nextStep={await nextStepOf(id)} corrected={judgeAgainAction} />
    </>
  );
}
