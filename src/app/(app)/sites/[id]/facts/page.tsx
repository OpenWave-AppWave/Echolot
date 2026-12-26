import { Register } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";
import { Header, titled } from "../header";
import { nextOf } from "../next";
import { SitePage } from "../site-page";

export const generateMetadata = titled("site.tabs.facts");

export default async function FactsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const [{ id }, search] = await Promise.all([params, searchParams]);
  return (
    <>
      <Header id={id} title="site.tabs.facts" />
      <Register id={id} task={await nextOf(id)} search={search} />
      <SitePage id={id} search={search} here={`/sites/${id}/facts`} />
    </>
  );
}
