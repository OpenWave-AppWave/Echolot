import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { articlesOnMap, StartArticle } from "@/features/articles";
import { startArticleAction } from "./actions";

/** The article about each question, or the button that begins one. */
export async function articleOfTopic(siteId: string) {
  const [t, of] = await Promise.all([getTranslations("map"), articlesOnMap(siteId)]);
  return {
    of,
    start: (topicId: string) => <StartArticle siteId={siteId} topicId={topicId} start={startArticleAction} />,
    line: (topicId: string) => {
      const one = of.get(topicId);
      return one && <p className="text-sm">{t("article")}: <Link href={one.href} className="underline underline-offset-4">{one.word}</Link></p>;
    },
  };
}
