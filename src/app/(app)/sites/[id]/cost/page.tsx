import { ReadingEstimate } from "@/features/answers";
import { CostAndRhythm } from "@/features/costs";
import { requireMember } from "@/platform/auth/session";
import { Header, titled } from "../header";

export const generateMetadata = titled("site.tabs.cost");

export default async function CostPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const [{ id }, search] = await Promise.all([params, searchParams]);
  return (
    <>
      <Header id={id} title="site.tabs.cost" />
      <CostAndRhythm siteId={id} search={search} estimate={(kind) => <ReadingEstimate siteId={id} kind={kind} />} />
    </>
  );
}
