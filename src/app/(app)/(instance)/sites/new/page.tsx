import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { SetUp } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("addSite"))("title") };
}

export default async function NewSitePage({ searchParams }: { searchParams: Promise<{ site?: string | string[] }> }) {
  await requireMember();
  const { site } = await searchParams;
  const [id] = [site].flat();
  // The address of the profile step from before each site had its own.
  if (id) redirect(`/sites/${encodeURIComponent(id)}/profile`);
  return <SetUp />;
}
