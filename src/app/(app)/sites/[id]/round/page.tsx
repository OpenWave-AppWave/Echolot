import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { estimateFor } from "@/features/answers";
import { RoundPage } from "@/features/cycles";
import { SiteHeader } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";
import { nextOf } from "../next";
import { roundDeps } from "../round-deps";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations())("rounds.list") };
}

export default async function SiteRoundPage({ params, searchParams }: Props) {
  await requireMember();
  const [{ id }, search] = await Promise.all([params, searchParams]);
  // A correction by a member is counted in first.
  await nextOf(id);
  return <RoundPage siteId={id} search={search} deps={roundDeps} header={(title) => <SiteHeader id={id} title={title} estimate={estimateFor} />} />;
}
