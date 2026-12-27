import { notFound } from "next/navigation";
import { GuideList } from "@/features/guides";
import { requireMember } from "@/platform/auth/session";
import { factsOfSite, SiteGuide, type Search } from "../guide";
import { Header, titled } from "../header";

export const generateMetadata = titled("site.tabs.guides");

export default async function SiteGuidesPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Search> }) {
  const { user } = await requireMember();
  const [{ id }, search] = await Promise.all([params, searchParams]);
  const facts = await factsOfSite(id);
  if (!facts) notFound();
  return (
    <>
      <Header id={id} title="site.tabs.guides" />
      <GuideList siteId={id} facts={facts} admin={user.role === "admin"} />
      <SiteGuide id={id} search={search} here={`/sites/${id}/guides`} />
    </>
  );
}
