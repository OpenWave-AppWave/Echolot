import { ReadingEstimate } from "@/features/answers";
import { CostAndRhythm } from "@/features/costs";
import { requireMember } from "@/platform/auth/session";

export default async function CostPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const [{ id }, search] = await Promise.all([params, searchParams]);
  return <CostAndRhythm siteId={id} search={search} estimate={(kind) => <ReadingEstimate siteId={id} kind={kind} />} />;
}
