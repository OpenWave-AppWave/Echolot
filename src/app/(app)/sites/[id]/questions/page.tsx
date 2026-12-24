import { Questions } from "@/features/questions";
import { SiteNextStep } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";
import { nextOf } from "../next";

export default async function QuestionsPage({ params }: { params: Promise<{ id: string }> }) {
  await requireMember();
  const { id } = await params;
  return <Questions id={id} nextStep={<SiteNextStep id={id} task={await nextOf(id)} />} />;
}
