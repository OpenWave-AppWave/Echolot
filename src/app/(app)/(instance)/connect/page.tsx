import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/page-header";
import { ConnectTools } from "@/features/accounts";
import { ModelCheck } from "@/features/answers";
import { requireAdmin } from "@/platform/auth/session";
import { SiteGuide, type Search } from "../../sites/[id]/guide";
import { toolGuides } from "../tool-guides";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("tools"))("title") };
}

export default async function ConnectPage({ searchParams }: { searchParams: Promise<Search> }) {
  await requireAdmin();
  const [t, search] = await Promise.all([getTranslations("tools"), searchParams]);
  return (
    <div className="grid w-full max-w-work min-w-0 gap-6">
      <PageHeader title={t("title")} description={t("intro")} />
      <ConnectTools modelCheck={<ModelCheck admin />} {...(await toolGuides(search))} />
      <SiteGuide id={null} search={search} here="/connect" />
    </div>
  );
}
