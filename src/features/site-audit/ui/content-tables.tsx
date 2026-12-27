import { and, eq, isNull } from "drizzle-orm";
import type { getFormatter } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";
import { Figure, FigureRow } from "@/components/figure";
import { Ledger } from "@/components/ledger";
import { Panel } from "@/components/panel";
import { db } from "@/platform/db/client";
import { firm } from "@/platform/db/schema";
import { FigureLink, FigureSheet, type Metric } from "@/platform/shell/figure-sheet";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CRITERIA } from "../content/card";
import { type Feature, featuresOf, FEATURES, isRead, sellingPages } from "../content/checks";
import { ranOut } from "../content/site-checks";
import type { CitedPage, Content, ContentPage, TopicNow } from "../content/material";
import { type ContentNow, whyNone } from "./content-stages";
import { stageAddress } from "./stage-of";
import { Explained, type T } from "./stage-parts";

type Format = Awaited<ReturnType<typeof getFormatter>>;
const SHOWN = 10;

/** Whether there is anybody to compare with: a firm chosen now, or one that was read in this measurement. */
export const isCompared = async (siteId: string, now: ContentNow | null) => !!now?.content.firms.length || (await db.$count(firm, and(eq(firm.siteId, siteId), isNull(firm.until)))) > 0;

/** What the pages of competitors that assistants cite have, beside one page of ours. */
export function Comparison({ now: { content, firms }, nameOf, link, page, headingLevel = 3, t, format }: { now: ContentNow; headingLevel?: 2 | 3; nameOf: (page: ContentPage) => string; link: (address: string) => string; /** The sheet of an own page. */ page: (address: string) => string; t: T; format: Format }) {
  const [ours] = sellingPages(content).filter(isRead).toSorted((a, b) => (b.card?.card.points ?? -1) - (a.card?.card.points ?? -1));
  const read = content.firms.filter(isRead);
  const unread = content.firms.filter((one) => !isRead(one));
  const pages: (ContentPage | CitedPage)[] = [...(ours ? [ours] : []), ...read];
  const yesNo = (value: boolean | null | undefined) => (value == null ? t("audit.noData") : t(value ? "audit.yes" : "audit.no"));
  const firmName = (one: CitedPage) => firms.get(one.firmId) ?? one.url;
  return (
    <Panel variant="plain" headingLevel={headingLevel} title={t("audit.compare.title")} description={headingLevel === 2 && t("audit.compare.help")}>
      <div className="grid min-w-0 gap-3">
        {/* The report has the room, and paper opens nothing. */}
        {headingLevel === 3 && <Explained text={t("audit.compare.help")} t={t} />}
        {!content.firms.length && <p className="text-sm text-text-secondary">{t(!content.answers?.valid ? "audit.compare.noAnswers" : content.answers.read < content.answers.valid ? "audit.compare.partly" : "audit.compare.none")}</p>}
        {read.length > 0 && ours && (
          <Table aria-label={t("audit.compare.title")}>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">{t("audit.compare.what")}</TableHead>
                <TableHead scope="col" className="min-w-28 whitespace-normal [overflow-wrap:anywhere]"><Link href={page(ours.address)} scroll={false} className="inline-flex min-h-6 items-center underline underline-offset-4 [overflow-wrap:anywhere]">{t("audit.compare.ours", { page: nameOf(ours) })}</Link></TableHead>
                {read.map((one) => (
                  <TableHead key={one.url} scope="col" className="min-w-28 whitespace-normal">
                    <Link id={`read-card-${one.url}`} href={link(one.url)} scroll={false} className="inline-flex min-h-6 items-center underline underline-offset-4 [overflow-wrap:anywhere]">{firmName(one)}</Link>
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow>
                <TableHead scope="row" className="whitespace-normal">{t("metrics.card_points.name")}</TableHead>
                {pages.map((one, i) => <TableCell key={i} className="whitespace-normal">{one.card ? `${t("audit.card.points", { points: one.card.card.points, all: one.card.card.judged * 2 })}, ${t("audit.card.judged", { count: one.card.card.judged, all: 12 })}` : t("audit.noData")}</TableCell>)}
              </TableRow>
              {CRITERIA.map((key) => (
                <TableRow key={key}>
                  <TableHead scope="row" className="whitespace-normal">{t(`audit.criteria.${key}`)}</TableHead>
                  {pages.map((one, i) => {
                    const points = one.card?.card.criteria.find((criterion) => criterion.key === key)?.points ?? null;
                    return <TableCell key={i} className="whitespace-normal">{points === null ? t("audit.card.notJudged") : t("audit.card.points", { points, all: 2 })}</TableCell>;
                  })}
                </TableRow>
              ))}
              {FEATURES.filter((key): key is Exclude<Feature, "differentiator"> => key !== "differentiator").map((key) => (
                <TableRow key={key}>
                  <TableHead scope="row" className="whitespace-normal">{t(`audit.features.${key}`)}</TableHead>
                  {pages.map((one, i) => <TableCell key={i} className="whitespace-normal">{key === "price" && (one.reading?.prices.first ?? one.reading?.prices.said) ? <span lang={one.reading!.language ?? undefined}>{one.reading!.prices.first ?? one.reading!.prices.said}</span> : yesNo(featuresOf(one)?.[key])}</TableCell>)}
                </TableRow>
              ))}
              <TableRow>
                <TableHead scope="row" className="whitespace-normal">{t("audit.compare.length")}</TableHead>
                {pages.map((one, i) => <TableCell key={i}>{format.number(one.reading!.words)}</TableCell>)}
              </TableRow>
            </TableBody>
          </Table>
        )}
        {unread.length > 0 && (
          <ul className="grid gap-1 text-sm text-text-secondary">
            {unread.map((one) => <li key={one.url} className="[overflow-wrap:anywhere]">{t("audit.compare.unread", { firm: firmName(one), reason: whyNone(one, t) })}</li>)}
          </ul>
        )}
      </div>
    </Panel>
  );
}

const STATE = { yes: "success", partly: "warning", no: "danger" } as const;
/** Which questions of customers the pages answer. Only the pages that were read are spoken of. */
export function Questions({ topics, pages, isAll, siteId, link, address, opened, measured, language, t }: { topics: TopicNow[]; pages: number; isAll: boolean; address: (to: Record<string, string>) => string; opened: unknown; /** When the run began. */ measured: string; siteId: string; link: (address: string) => { href: string; name: string } | null; language: string | null; t: T }) {
  const checked = topics.filter(({ state }) => state);
  const order = ["no", "partly", "yes", null];
  const sorted = topics.toSorted((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
  const listed = isAll ? sorted : sorted.filter(({ state }) => state === "no" || state === "partly").slice(0, SHOWN);
  const missingOf = (missing: string) => (missing === "no_fact" || missing === "buried" ? t(`audit.questions.${missing}`) : <span lang={language ?? undefined}>{missing}</span>);
  return (
    <Panel variant="plain" headingLevel={3} title={<span id="audit-questions" tabIndex={-1}>{t("audit.questions.title")}</span>}>
      <div className="grid min-w-0 gap-3" data-testid="questions-answered">
        <Explained text={t("audit.questions.help", { pages })} t={t} />
        {!checked.length ? <p className="text-sm text-text-secondary">{t(topics.length ? "audit.questions.unread" : "audit.questions.none")}</p> : (
          <FigureRow>
            <Figure label={t("metrics.questions_answered.name")} value={t("audit.of", { count: checked.filter(({ state }) => state === "yes").length, all: checked.length })} note={<>{checked.length < topics.length && t("audit.questions.notChecked", { count: topics.length - checked.length })} <FigureLink metric="questions_answered" href={address({ figure: "questions_answered" })} /></>} />
          </FigureRow>
        )}
        {checked.length > 0 && listed.length > 0 && (
          <ul className="grid">
            {listed.map(({ id, question, state, page, quote, missing }) => {
              const at = page && link(page);
              return (
                <li key={id} className="grid gap-1.5 border-b border-border py-3 text-sm [overflow-wrap:anywhere]">
                  <span className="flex flex-wrap items-center gap-2"><Badge variant={state ? STATE[state] : "neutral"}>{t(`audit.questions.${state ?? "unknown"}`)}</Badge><span lang={language ?? undefined}>{question}</span></span>
                  {missing && <span className="text-text-secondary">{t("audit.questions.missing")} {missingOf(missing)}</span>}
                  {quote && <span className="text-text-secondary">{at && <><Link href={at.href} scroll={false} className="underline underline-offset-4">{at.name}</Link>: </>}<q lang={language ?? undefined}>{quote}</q></span>}
                </li>
              );
            })}
          </ul>
        )}
        {checked.length > 0 && (isAll || listed.length < topics.length) && (
          <Link href={stageAddress(siteId, 5)(isAll ? {} : { all: "questions" })} scroll={false} className="justify-self-start text-sm underline underline-offset-4">{isAll ? t("audit.questions.less") : t("audit.questions.all", { count: topics.length })}</Link>
        )}
        {opened === "questions_answered" && checked.length > 0 && (
          <FigureSheet metric="questions_answered" value={t("audit.of", { count: checked.filter(({ state }) => state === "yes").length, all: checked.length })} of={t("figure.checkedQuestions", { count: checked.length, all: topics.length })} measured={measured} back={address({})}>
            <ul className="grid">
              {sorted.map(({ id, question, state }) => (
                <li key={id} className="flex items-start justify-between gap-4 border-b border-border py-2 text-sm [overflow-wrap:anywhere]">
                  <Link href={`/sites/${siteId}/questions?topic=${id}`} lang={language ?? undefined} className="min-w-0 underline underline-offset-4">{question}</Link>
                  <Badge variant={state ? STATE[state] : "neutral"}>{t(`audit.questions.${state ?? "unknown"}`)}</Badge>
                </li>
              ))}
            </ul>
          </FigureSheet>
        )}
      </div>
    </Panel>
  );
}

/** The whole website, as the last walk through it found it. */
export function Crawl({ content: { crawl, sitemap }, link, address, opened, timeZone, t, format }: { content: Content; link: (address: string) => { href: string; name: string } | null; address: (to: Record<string, string>) => string; opened: unknown; timeZone: string; t: T; format: Format }) {
  const facts = crawl?.facts;
  const isRead = !!facts && facts.status === "no_errors" && facts.read > 0;
  const isCut = !!facts?.most && facts.crawled >= facts.most;
  const isWhole = isRead && ranOut(facts);
  const isOrphans = isWhole && !!sitemap && sitemap.total > 0 && !sitemap.partly;
  // What a walk that was cut short counted is the least there is.
  const figure = (value: number, isExact: boolean) => (isExact ? format.number(value) : value > 0 ? t("audit.atLeast", { count: value }) : null);
  const name = (url: string) => {
    const page = link(url);
    return <span className="[overflow-wrap:anywhere]">{page ? <Link href={page.href} scroll={false} className="underline underline-offset-4">{page.name}</Link> : url}</span>;
  };
  const list = (rows: { key: string; label: ReactNode; value: ReactNode }[], all: number) => (
    <>
      {rows.length > 0 ? <Ledger rows={rows} /> : <p className="text-sm">{t("audit.nothing")}</p>}
      {all > rows.length && <p className="text-sm text-text-secondary">{t("figure.shown", { shown: rows.length, total: all })}</p>}
    </>
  );
  const figures: { metric: Metric; value: string | null; note?: string; rows: ReactNode }[] = !isRead ? [] : [
    { metric: "broken_links", value: figure(facts.brokenLinks, isWhole && !facts.linksPartly), note: facts.linksPartly ? t("audit.crawl.linksPartly") : isWhole ? undefined : t("audit.crawl.partly"), rows: list(facts.broken.map(({ to, status }) => ({ key: to, label: name(to), value: status })), facts.brokenLinks) },
    { metric: "orphan_pages", value: isOrphans ? format.number(facts.orphanPages) : null, note: isOrphans ? undefined : t(isWhole ? "audit.crawl.noSitemap" : "audit.crawl.cutShort"), rows: list(isOrphans ? facts.orphans.map((url) => ({ key: url, label: name(url), value: null })) : [], isOrphans ? facts.orphanPages : 0) },
    { metric: "repeated_titles", value: figure(facts.repeatedTitles, isWhole), note: isWhole ? undefined : t("audit.crawl.partly"), rows: list(facts.titles.map(({ title, pages, count }) => ({ key: title, label: <span className="grid"><span>{title}</span>{pages.map((url) => <span key={url}>{name(url)}</span>)}</span>, value: t("audit.onPages", { count }) })), facts.repeatedTitles) },
  ];
  const shown = figures.find(({ metric }) => metric === opened);
  return (
    <Panel variant="plain" headingLevel={3} title={t("audit.crawl.title")} description={isRead ? t("audit.crawl.help", { when: format.dateTime(crawl.at, { dateStyle: "medium", timeZone }), count: facts.crawled }) : undefined}>
      {!isRead ? <p className="text-sm text-text-secondary">{t(!facts ? "audit.crawl.unread" : facts.status === "forbidden_robots" ? "audit.crawl.robots" : "audit.crawl.failed")}</p> : (
        <div className="grid gap-3">
          <FigureRow>
            {figures.map(({ metric, value, note }) => <Figure key={metric} label={t(`metrics.${metric}.name`)} value={value} note={<>{note} <FigureLink metric={metric} href={address({ figure: metric })} /></>} />)}
          </FigureRow>
          {isCut && <p className="text-sm">{t("audit.crawl.cut", { count: facts.most! })}</p>}
          {shown && <FigureSheet metric={shown.metric} value={shown.value} note={shown.note} of={t("figure.crawled", { count: facts.crawled, links: facts.links })} measured={format.dateTime(crawl.at, { dateStyle: "long", timeZone })} back={address({})}>{shown.value === null ? <p className="text-sm text-text-secondary">{t("audit.noData")}</p> : shown.rows}</FigureSheet>}
        </div>
      )}
    </Panel>
  );
}

export function Pictures({ siteId, pictures, nameOf, t }: { siteId: string; pictures: Content["pictures"]; nameOf: (address: string) => string; t: T }) {
  if (!pictures.length) return null;
  return (
    <Panel variant="plain" headingLevel={3} title={t("audit.pictures.title")} description={t("audit.pictures.help")}>
      <ul className="grid grid-cols-1 items-start gap-6 @xl:grid-cols-2" data-testid="pictures">
        {pictures.map(({ id, screen, address }) => {
          const name = t(`audit.pictures.${screen}`, { page: nameOf(address) });
          const src = `/api/sites/${siteId}/pictures/${id}`;
          return (
            <li key={id} className="grid min-w-0 content-start gap-2">
              <a href={src} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-md border border-border">
                {/* A stored picture behind the sign-in: next/image would ask for it without the cookie. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={src} alt={name} loading="lazy" className={screen === "phone" ? "mx-auto aspect-[390/844] w-40 object-cover object-top" : "aspect-[1440/900] w-full object-cover object-top"} />
                <span className="sr-only">{t("register.newTab")}</span>
              </a>
              <span className="text-xs text-muted-foreground" aria-hidden="true">{name}</span>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
