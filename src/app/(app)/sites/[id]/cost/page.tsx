import { ReadingEstimate } from "@/features/answers";
import { CostAndRhythm } from "@/features/costs";
import { Rhythm } from "@/features/cycles";
import { ListEstimate, ReadingsPanel } from "@/features/search";
import { requireMember } from "@/platform/auth/session";
import { Header, titled } from "../header";
import { nextStepOf } from "../next";

export const generateMetadata = titled("site.tabs.cost");

export default async function CostPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user } = await requireMember();
  const [{ id }, search] = await Promise.all([params, searchParams]);
  return (
    <>
      <Header id={id} title="site.tabs.cost" />
      <CostAndRhythm siteId={id} search={search} estimate={(kind) => <ReadingEstimate siteId={id} kind={kind} />} rhythm={<Rhythm siteId={id} estimate={<><ReadingEstimate siteId={id} kind="cycle" /><span className="block"><ListEstimate monthly /></span></>} />} readings={<ReadingsPanel siteId={id} admin={user.role === "admin"} />} nextStep={await nextStepOf(id, true)} />
    </>
  );
}
