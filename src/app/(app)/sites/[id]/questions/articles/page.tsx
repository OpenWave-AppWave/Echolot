import { notFound } from "next/navigation";
import { z } from "zod";
import { ArticleList } from "@/features/articles";
import { QuestionTabs } from "@/features/questions";
import { requireMember } from "@/platform/auth/session";
import { Header, titled } from "../../header";

export const generateMetadata = titled("map.tab.articles");

export default async function ArticlesPage({ params }: { params: Promise<{ id: string }> }) {
  await requireMember();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  return (
    <>
      <Header id={id} title="site.tabs.questions" />
      <div className="grid min-w-0 grid-cols-1 gap-8">
        <QuestionTabs siteId={id} current="articles" />
        <ArticleList siteId={id} />
      </div>
    </>
  );
}
