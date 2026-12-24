import { Register } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";
import { nextOf } from "../../next";
import { SitePage } from "../../site-page";

export default async function FactsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const { id } = await params;
  return (
    <>
      <Register id={id} task={await nextOf(id)} />
      <SitePage id={id} search={await searchParams} here={`/sites/${id}/settings/facts`} />
    </>
  );
}
