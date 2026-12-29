import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Facts } from "@/components/facts";
import { Badge } from "@/components/ui/badge";
import { hitClass } from "@/components/ui/control";
import { cn } from "cn";
import type { ArticleVerdict } from "@/platform/db/schema";
import { withoutQueryValues } from "@/platform/db/client";
import { reasonText } from "@/platform/providers/reasons";
import { endedZero } from "@/platform/runs/start-run";
import { Conclusion } from "@/platform/shell/calm";
import { Closed } from "@/platform/shell/explain";
import { RunProgress } from "@/platform/shell/run-progress";
import { fileOf, markdownOf, pageHtmlOf, scriptOf, slugOf } from "../files";
import { mayLeave } from "../load";
import type { MaterialOf } from "../material";
import { articleView, type View } from "../view";
import { Asks } from "./asks";
import { Close, Revise } from "./close";
import { Editor } from "./editor";
import { FindIt, HandOver } from "./hand-over";
import type { ArticleActions } from "./kinds";
import { Preview } from "./preview";
import { Sources } from "./sources";

const TONE = { asking: "neutral", draft: "info", approved: "success", published: "success", closed: "neutral" } as const;
type T = Awaited<ReturnType<typeof getTranslations>>;
type Format = Awaited<ReturnType<typeof getFormatter>>;

/** One article: how it stands, the one next step, and nothing that belongs to a later state. */
export async function ArticleScreen({ siteId, articleId, materialOf, actions }: { siteId: string; articleId: string; materialOf: MaterialOf; actions: ArticleActions }) {
  const [t, format, view] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(articleView(siteId, articleId, materialOf))]);
  if (!view) notFound();
  const { own, about, material, text, findings, isRead, isLapsed, works } = view;
  const lang = about.language ?? undefined;
  const day = (at: Date | string) => format.dateTime(new Date(at), { dateStyle: "long", timeZone: about.timeZone });
  const isText = own.state === "draft" || own.state === "approved";
  const asks = own.asks.map(({ key, answer, isUnknown }) => ({ key, answer: answer ?? "", isUnknown }));
  const files = text && own.approvedAt && mayLeave(view) ? { ...text, author: own.author!, approvedAt: own.approvedAt, brand: about.brand!, language: about.language ?? "", home: about.displayUrl } : null;
  const isBeforeZero = isText && !(await endedZero(siteId));
  const editor = text && isText && (
    <Editor siteId={siteId} id={own.id} saved={{ version: own.version, title: text.title, description: text.description, author: own.author ?? "", body: text.body }}
      findings={findings.filter(({ code }) => code !== "fact_ended")} isRead={isRead} isApproved={own.state === "approved" && !isLapsed} works={works} isBeforeZero={isBeforeZero} lang={lang} actions={actions} />
  );
  return (
    <article className="grid w-full max-w-work min-w-0 grid-cols-1 gap-10" data-testid="article-one">
      <header className="grid min-w-0 gap-4">
        <Link href={`/sites/${siteId}/questions/articles`} className={cn(hitClass, "justify-self-start text-sm underline underline-offset-4")}>{t("articles.back")}</Link>
        <h1 lang={lang} className="text-2xl font-medium text-balance [overflow-wrap:anywhere]">{material.question}</h1>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          <Badge variant={isLapsed && isText ? "warning" : TONE[own.state]}>{t(`articles.states.${own.state}`)}</Badge>
          {own.state === "approved" && own.approvedAt && <span className="text-text-secondary">{view.approvedBy ? t("articles.approvedBy", { name: view.approvedBy, when: day(own.approvedAt) }) : day(own.approvedAt)}</span>}
        </div>
        {isLapsed && own.state !== "closed" && <p className="max-w-[56ch] text-sm" data-testid="article-lapsed">{t("articles.lapsedHelp")}</p>}
      </header>
      {works && <RunProgress steps={view.steps} starting={t("articles.starting")} expect={t("articles.expect")} />}
      {view.problem && <p className="max-w-[56ch] text-sm" role="status">{t("articles.failed", { reason: reasonText(t, view.problem) })}</p>}

      {own.state === "asking" && !works && (
        <section className="grid gap-5">
          <Conclusion>{t("articles.asks.title")}</Conclusion>
          <Asks siteId={siteId} id={own.id} asks={asks} isFirst lang={lang} actions={actions} />
        </section>
      )}
      {own.state === "draft" && editor}
      {own.state === "approved" && (
        <>
          {files && !works && (
            <section className="grid gap-4" data-testid="article-hand">
              <Conclusion>{t("articles.hand.title")}</Conclusion>
              <p className="max-w-[56ch] text-sm text-text-secondary">{t("articles.hand.help")}</p>
              <HandOver files={{ html: pageHtmlOf(files), markdown: markdownOf(files), data: scriptOf(files), file: fileOf(files), name: slugOf(files.title) }} />
            </section>
          )}
          {!isLapsed && (
            <section className="grid gap-4">
              <h2 className="text-base font-medium">{t("articles.find.title")}</h2>
              {own.seen && <p className="max-w-[56ch] text-sm [overflow-wrap:anywhere]" role="status" data-testid="article-seen">{t(`articles.find.${own.seen.outcome}`, { url: own.seen.url, when: day(own.seen.at) })}</p>}
              <FindIt siteId={siteId} id={own.id} typed={own.typedUrl} works={works} actions={actions} />
            </section>
          )}
          {isLapsed ? editor : <Closed title={t("articles.editor.open")}>{editor}</Closed>}
        </>
      )}
      {own.state === "published" && <Published view={view} t={t} format={format} day={day} siteId={siteId} lang={lang} actions={actions} />}
      {own.state === "closed" && (
        <section className="grid gap-3 text-sm">
          <Conclusion>{t(`articles.closed.${own.closeReason!}`)}</Conclusion>
          {own.closeNote && <p lang={lang} className="max-w-[56ch] [overflow-wrap:anywhere]">{own.closeNote}</p>}
          <p className="max-w-[56ch] text-text-secondary">{t("articles.closedHelp")}</p>
        </section>
      )}

      {text && !isText && <Closed title={t("articles.text")}><Preview title={text.title} body={text.body} lang={lang} /></Closed>}
      {(own.state === "asking" || isText) && (
        <div className="grid gap-3">
          <Closed title={t("articles.facts")} count={material.facts.length}>
            {material.facts.length ? <Facts items={material.facts.map((one) => ({ key: one.id, label: [t(`register.types.${one.type as "price"}`), one.subject].filter(Boolean).join(", "), value: <span lang={lang}>{one.value}</span> }))} /> : <p className="max-w-[56ch] text-sm text-text-secondary">{t("articles.noFacts")}</p>}
            <p className="text-sm"><Link href={`/sites/${siteId}/facts`} className="underline underline-offset-4">{t("articles.toFacts")}</Link></p>
          </Closed>
          <Closed title={t("articles.sources.title")} count={own.sources.length}><Sources siteId={siteId} id={own.id} sources={own.sources} actions={actions} /></Closed>
          {isText && <Closed title={t("articles.asks.after")}><Asks siteId={siteId} id={own.id} asks={asks} isFirst={false} lang={lang} actions={actions} /></Closed>}
          <Closed title={t("articles.close.title")}><Close siteId={siteId} id={own.id} actions={actions} /></Closed>
        </div>
      )}
    </article>
  );
}

function figuresOf({ figures }: ArticleVerdict, t: T, format: Format) {
  const none = t("audit.noData");
  const share = (one: { hits: number; of: number } | null) => (one ? t("audit.of", { count: one.hits, all: one.of }) : none);
  return [
    { key: "index", label: t("articles.figure.index"), value: figures.index ? t(`articles.index.${figures.index}`) : none },
    { key: "ten", label: t("articles.figure.firstTen"), value: share(figures.firstTen) },
    { key: "clicks", label: t("articles.figure.clicks"), value: figures.clicks === null ? none : format.number(figures.clicks) },
    { key: "cited", label: t("articles.figure.cited"), value: share(figures.cited) },
    { key: "visits", label: t("articles.figure.visits"), value: figures.visits === null ? none : format.number(figures.visits) },
  ];
}

function Published({ view: { own, isLapsed }, t, format, day, siteId, lang, actions }: { view: View; t: T; format: Format; day: (at: Date | string) => string; siteId: string; lang: string | undefined; actions: ArticleActions }) {
  const [last, ...before] = own.verdicts.toReversed();
  const { url, checks, differs, outcome } = own.seen!;
  const wrong = checks ? ([["isIndexable", "noindex"], ["isCanonical", "canonical"], ["hasData", "data"]] as const).filter(([key]) => !checks[key]).map(([, name]) => name) : [];
  return (
    <>
      <section className="grid gap-4" data-testid="article-verdict">
        <Conclusion>{last ? t(`articles.verdict.${last.word}`) : t("articles.waits")}</Conclusion>
        <p className="max-w-[56ch] text-sm">{last ? [t(`articles.why.${last.why ?? last.word}`, { page: last.with ?? "" }), t("articles.judgedOn", { day: last.day, when: day(last.at) })].join(" ") : t("articles.waitsHelp", { when: day(new Date(own.publishedAt!.getTime() + 28 * 86_400_000)) })}</p>
        {last && <Facts items={figuresOf(last, t, format)} />}
      </section>
      <section className="grid gap-3 text-sm" data-testid="article-page">
        <h2 className="text-base font-medium">{t("articles.page.title")}</h2>
        <p className="[overflow-wrap:anywhere]"><a href={url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">{url}</a></p>
        {outcome !== "found" && <p className="max-w-[56ch]">{t(`articles.page.${outcome}`)}</p>}
        {wrong.length > 0 ? <ul className="grid max-w-[56ch] list-disc gap-1 pl-5">{wrong.map((name) => <li key={name}>{t(`articles.page.wrong.${name}`)}</li>)}</ul> : checks && <p>{t("articles.page.good")}</p>}
        {differs.length > 0 && <div className="grid gap-2"><p>{t("articles.page.differs")}</p><ul className="grid gap-2">{differs.map((one) => <li key={one}><q lang={lang} className="text-text-secondary [overflow-wrap:anywhere]">{one}</q></li>)}</ul></div>}
        <p className="text-xs text-muted-foreground">{t("articles.page.seen", { when: day(own.seen!.at) })}</p>
      </section>
      <Revise siteId={siteId} id={own.id} isNeeded={isLapsed || last?.word === "improve" || last?.word === "join"} actions={actions} />
      {before.length > 0 && <Closed title={t("articles.verdictsBefore")} count={before.length}>{before.map((one) => <div key={one.day} className="grid gap-3"><p className="text-sm">{t(`articles.verdict.${one.word}`)}. {t("articles.judgedOn", { day: one.day, when: day(one.at) })}</p><Facts items={figuresOf(one, t, format)} /></div>)}</Closed>}
    </>
  );
}
