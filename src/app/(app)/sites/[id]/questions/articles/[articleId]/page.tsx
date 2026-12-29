import { notFound } from "next/navigation";
import { z } from "zod";
import { type ArticleActions, ArticleScreen } from "@/features/articles";
import { requireMember } from "@/platform/auth/session";
import { Header, titled } from "../../../header";
import { addSourceAction, approveAction, closeAction, dropSourceAction, reviseAction, saveAnswersAction, saveTextAction, vouchAction, workAction } from "../actions";
import { materialOf } from "../material";

export const generateMetadata = titled("articles.one");

const ACTIONS: ArticleActions = { saveAnswers: saveAnswersAction, saveText: saveTextAction, addSource: addSourceAction, dropSource: dropSourceAction, vouch: vouchAction, approve: approveAction, revise: reviseAction, close: closeAction, work: workAction };

export default async function ArticlePage({ params }: { params: Promise<{ id: string; articleId: string }> }) {
  await requireMember();
  const { id, articleId } = await params;
  if (!z.uuid().safeParse(id).success || !z.uuid().safeParse(articleId).success) notFound();
  return (
    <>
      <Header id={id} />
      <ArticleScreen siteId={id} articleId={articleId} materialOf={materialOf} actions={ACTIONS} />
    </>
  );
}
