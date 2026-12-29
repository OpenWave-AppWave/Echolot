import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Figure, FigureRow } from "@/components/figure";
import { Panel } from "@/components/panel";
import { buttonVariants } from "@/components/ui/button";
import { withoutQueryValues } from "@/platform/db/client";
import { Conclusion, WhereFrom } from "@/platform/shell/calm";
import { Closed } from "@/platform/shell/explain";
import { articlesOf, type Listed } from "../view";

const IN_WORK = ["asking", "draft", "approved"];
const toImprove = ({ state, verdict, isLapsed }: Listed) => state === "published" && (isLapsed || verdict?.word === "improve" || verdict?.word === "join");
type T = Awaited<ReturnType<typeof getTranslations>>;

/** What to do next with an article, or how it does. */
function wordOf(one: Listed, t: T): string {
  if (one.state === "published") return t(one.isLapsed ? "articles.lapsed" : one.verdict ? `articles.verdict.${one.verdict.word}` : "articles.waits");
  if (one.state === "approved" && one.isLapsed) return t("articles.lapsed");
  return t(`articles.next.${one.state}`);
}

/** For the map of questions: the article of each question and a word about it. */
export async function articlesOnMap(siteId: string) {
  const [t, all] = await Promise.all([getTranslations(), withoutQueryValues(articlesOf(siteId))]);
  return new Map((all?.rows ?? []).filter(({ state }) => state !== "closed").map((one) => [one.topicId, { href: `/sites/${siteId}/questions/articles/${one.id}`, word: `${t(`articles.states.${one.state}`)}: ${wordOf(one, t)}` }]));
}

export async function ArticleList({ siteId }: { siteId: string }) {
  const [t, format, found] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(articlesOf(siteId))]);
  if (!found) notFound();
  const { rows, zone, language } = found;
  const [work, published, closed] = [rows.filter(({ state }) => IN_WORK.includes(state)), rows.filter(({ state }) => state === "published"), rows.filter(({ state }) => state === "closed")];
  const improve = published.filter(toImprove);
  const judged = published.filter(({ verdict }) => verdict?.day === 90 && verdict.word !== "unknown");
  const map = `/sites/${siteId}/questions?part=map`;
  const line = (one: Listed) => (
    <li key={one.id} className="grid gap-x-6 gap-y-1 border-t border-border py-3 text-sm @2xl/main:grid-cols-[minmax(0,1fr)_auto]" data-testid="article">
      <span className="grid min-w-0 gap-0.5">
        <span><Link href={`/sites/${siteId}/questions/articles/${one.id}`} lang={language ?? undefined} className="inline-flex min-h-6 items-center font-medium underline underline-offset-4 [overflow-wrap:anywhere]">{one.question}</Link></span>
        <span className="text-text-secondary">{one.state === "closed" ? t(`articles.closed.${one.closeReason!}`) : wordOf(one, t)}</span>
      </span>
      <span className="text-text-secondary @2xl/main:text-right">{t(`articles.states.${one.state}`)}<span className="block text-xs text-muted-foreground">{format.dateTime(one.publishedAt ?? one.changedAt, { dateStyle: "medium", timeZone: zone })}</span></span>
    </li>
  );
  if (!rows.length) return (
    <div className="grid justify-items-start gap-5" data-testid="articles">
      <Conclusion>{t("articles.none")}</Conclusion>
      <p className="max-w-[56ch] text-sm text-text-secondary">{t("articles.noneHelp")}</p>
      <Link href={map} className={buttonVariants()}>{t("articles.toMap")}</Link>
    </div>
  );
  return (
    <div className="grid w-full max-w-work min-w-0 grid-cols-1 gap-10" data-testid="articles">
      <div className="grid gap-5">
        <Conclusion>{improve.length ? t("articles.said.improve", { count: improve.length }) : work.length ? t("articles.said.work", { count: work.length }) : t("articles.said.published", { count: published.length })}</Conclusion>
        <FigureRow primary className="grid-cols-1 @md/main:grid-cols-3">
          <Figure size="lg" label={t("articles.figures.work")} value={format.number(work.length)} note={t("articles.figures.atOnce")} />
          <Figure size="lg" label={t("articles.figures.published")} value={format.number(published.length)} note={t("articles.figures.found")} />
          <Figure size="lg" label={t("articles.figures.works")} value={judged.length ? format.number(judged.filter(({ verdict }) => verdict!.word === "works").length) : <span className="text-muted-foreground">{t("audit.noData")}</span>} note={judged.length ? t("articles.figures.judged", { count: judged.length }) : t("articles.figures.notJudged")} />
        </FigureRow>
      </div>
      {work.length > 0 && <Panel variant="plain" title={t("articles.inWork")}><ul>{work.map(line)}</ul></Panel>}
      {published.length > 0 && <Panel variant="plain" title={t("articles.onSite")}><ul>{published.toSorted((a, b) => Number(toImprove(b)) - Number(toImprove(a))).map(line)}</ul></Panel>}
      <p><Link href={map} className={buttonVariants({ variant: "secondary" })}>{t("articles.toMap")}</Link></p>
      <div className="grid gap-3">
        {closed.length > 0 && <Closed title={t("articles.closedOnes")} count={closed.length}><ul>{closed.map(line)}</ul></Closed>}
        <WhereFrom><p>{t("articles.how.start")}</p><p>{t("articles.how.publish")}</p><p>{t("articles.how.verdict")}</p></WhereFrom>
      </div>
    </div>
  );
}
