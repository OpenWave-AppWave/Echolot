import { notFound } from "next/navigation";
import { z } from "zod";
import { GROUP_FILTERS, NewTopics } from "@/features/search";
import { requireMember } from "@/platform/auth/session";
import { Header, titled } from "../header";
import { SitePage } from "../site-page";
import { chooseGroupAction } from "./actions";

const ASKED = z.object({
  show: z.enum(GROUP_FILTERS).optional().catch(undefined),
  purpose: z.enum(["offer", "advice"]).optional().catch(undefined),
  group: z.string().max(200).optional().catch(undefined),
  rows: z.coerce.number().int().min(1).max(1000).optional().catch(undefined),
});

export const generateMetadata = titled("site.tabs.topics");

export default async function SiteTopicsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const [{ id }, search] = await Promise.all([params, searchParams]);
  if (!z.uuid().safeParse(id).success) notFound();
  return (
    <>
      <Header id={id} title="site.tabs.topics" />
      <NewTopics siteId={id} choose={chooseGroupAction} {...ASKED.parse(search)} />
      <SitePage id={id} search={search} here={`/sites/${id}/topics`} />
    </>
  );
}
