import { Answers } from "@/features/answers";
import { SiteNextStep } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";
import { nextOf } from "../next";

export default async function AnswersPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const [{ id }, search] = await Promise.all([params, searchParams]);
  return <Answers id={id} search={search} nextStep={<SiteNextStep id={id} task={await nextOf(id)} />} />;
}
