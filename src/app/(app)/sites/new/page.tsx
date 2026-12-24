import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { SetUp } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("addSite"))("title") };
}

export default async function NewSitePage({ searchParams }: { searchParams: Promise<{ site?: string | string[] }> }) {
  await requireMember();
  const { site } = await searchParams;
  return <SetUp id={[site].flat()[0]} />;
}
