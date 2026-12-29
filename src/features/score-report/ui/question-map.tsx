import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";
import { z } from "zod";
import { Facts } from "@/components/facts";
import { FilterBar } from "@/components/filter-bar";
import { Ledger } from "@/components/ledger";
import { LiveFilterForm } from "@/components/live-filter-form";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { withoutQueryValues } from "@/platform/db/client";
import { SUBJECTS } from "@/platform/db/question-kinds";
import type { TaskState } from "@/platform/db/schema";
import { AddressSheet } from "@/platform/shell/address-sheet";
import { Conclusion, ShareRow, toneOf, WhereFrom } from "@/platform/shell/calm";
import { FigureLink, FigureSheet } from "@/platform/shell/figure-sheet";
import { ShowMore } from "@/platform/shell/show-more";
import { answeredBySubject, inOrder, type MapRow, type MapTopic, onMap } from "../question-map";
import { mapOf } from "../read";
import type { Format, T } from "./guide-text";
import { STATE as TASK } from "./task-page";

const AT_ONCE = 20;
const LIST = "question-map";
/** The address is typed by anybody: what it does not say well is as if it said nothing. */
const SHOWN = z.object({ subject: z.enum(SUBJECTS).optional().catch(undefined), show: z.coerce.number().int().min(1).max(150).catch(1), topic: z.uuid().optional().catch(undefined), figure: z.enum(["questions_answered", "answers_vacant", "question_ours", "others_cited", "topic_in_google"]).optional().catch(undefined) });
export const MARK = { yes: "success", partly: "warning", no: "danger" } as const;

type Row = MapRow & { quote: string | null; missing: string | null; page: string | null; task: { id: string; state: TaskState } | null; /** Where its phrases stand in Google, in words. Null: none is followed. */ google: string | null; article: Article | null };
/** What another feature says of the article about a question. `start`: the button that begins one. */
type Article = { href: string; word: string };
export type Articles = { of: ReadonlyMap<string, Article>; start: (topicId: string) => ReactNode };

/** What a page puts around the map. `head`: what it says first while there is no map. `other`: another part in place of the map. */
type Frame = { head?: ReactNode; step?: ReactNode; tabs?: ReactNode; other?: ReactNode; end?: ReactNode };

/** Every known question of customers beside what the website and the assistants do with it: first how many the website answers, then the questions. Before a measurement held one of them against anything it says that the map comes later. */
export async function QuestionMap({ id, topics, search, google, articles, frame = () => ({}) }: { id: string; topics: MapTopic[]; search: Record<string, string | string[] | undefined>; /** What another feature says of Google, by topic. */ google?: { measured: string | null; topics: ReadonlyMap<string, string> }; articles?: Articles; frame?: (isMapped: boolean) => Frame }) {
  const shown = SHOWN.parse(search);
  const [t, format, now] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(mapOf(id))]);
  if (!now || !topics.length || (!now.held && !now.measured)) {
    const { head, step, tabs, other } = frame(false);
    return <>{(head || step) && <div className="grid gap-5">{head}{step}</div>}<div className="grid min-w-0 gap-6">{tabs}{other || <p className="max-w-[56ch] text-sm text-text-secondary">{t("map.later")}</p>}</div></>;
  }
  const { step, tabs, other, end } = frame(true);
  const { about: { timeZone, language }, held, measured, answered, asked, tasks } = now;
  const lang = language ?? undefined;
  const rows = inOrder(onMap(topics, asked).map((topic): Row => {
    const { state = null, quote = null, missing = null, page = null } = (!topic.aside && answered.get(topic.id)) || {};
    return { ...topic, state, quote, missing, page, asked: asked.get(topic.id) ?? null, task: tasks.get(topic.id) ?? null, google: google?.topics.get(topic.id) ?? null, article: articles?.of.get(topic.id) ?? null };
  }));
  const here = rows.filter(({ subject }) => !shown.subject || subject === shown.subject);
  const listed = here.slice(0, AT_ONCE * shown.show);
  const opened = rows.find((one) => one.id === shown.topic);
  const address = (to: Record<string, string | number | undefined>) => `/sites/${id}/questions?${new URLSearchParams([["part", "map"], ...Object.entries(to).flatMap(([name, value]) => (value && value !== 1 ? [[name, `${value}`]] : []))])}`;
  const view = { subject: shown.subject, show: shown.show };
  const day = (at: Date) => format.dateTime(at, { dateStyle: "long", timeZone });
  const subjects = SUBJECTS.filter((one) => rows.some(({ subject }) => subject === one));
  // The conclusion and the bars count the same questions: those that were held against the pages.
  const totals = answeredBySubject(rows);
  const checked = rows.filter(({ state }) => state);
  const [hits, partly] = (["yes", "partly"] as const).map((state) => checked.filter((one) => one.state === state).length);
  const unchecked = rows.filter(({ state, aside }) => !state && !aside);
  const notChecked = unchecked.length > 0 && t("audit.questions.notChecked", { count: unchecked.length });
  const heldAt = held && checked.length ? t("map.held", { when: day(held.at) }) : t("map.notHeld");
  const columns = ["questions_answered", "question_ours", ...(google?.topics.size ? (["topic_in_google"] as const) : []), "answers_vacant", "others_cited"] as const;
  return (
    <>
      <div className="grid gap-5">
        <Conclusion>{!checked.length ? heldAt : t(partly ? "map.said" : "map.saidFull", { hits, of: checked.length, partly })}</Conclusion>
        {step}
        {totals.length > 0 && (
          <section className="grid gap-4" data-testid="question-subjects">
            <h2 className="text-base font-medium">{t("map.bySubject")}</h2>
            <ul aria-label={t("map.totals")} className="grid gap-x-8 gap-y-4 @3xl/main:grid-cols-2">
              {/* What the website leaves open most stands first. */}
              {totals.toSorted((a, b) => a.hits / a.of - b.hits / b.of || b.of - a.of).map((one) => (
                <ShareRow key={one.subject} label={<span className="font-medium first-letter:uppercase">{t(`questions.subjects.${one.subject}`)}</span>} value={one.hits} of={one.of} tone={toneOf(one.hits, one.of, one.of > 1)} />
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">{heldAt} {notChecked}</p>
          </section>
        )}
      </div>
      <div className="grid min-w-0 gap-6">
        {tabs}
        {other || (
          <div id={LIST} tabIndex={-1} role="region" aria-label={t("map.title")} className="grid min-w-0 gap-4 focus-visible:outline-offset-4" data-testid="question-map">
            <FilterBar chips={shown.subject ? [{ key: "subject", label: t(`questions.subjects.${shown.subject}`), removeHref: address({}), removeLabel: t(`questions.subjects.${shown.subject}`) }] : []}>
              <LiveFilterForm keep={["part"]} className="grid gap-1.5 sm:w-72">
                <Label htmlFor="subject">{t("map.subject")}</Label>
                <Select id="subject" name="subject" defaultValue={shown.subject ?? ""} markActive options={[{ value: "", label: t("map.all") }, ...subjects.map((value) => ({ value, label: t(`questions.subjects.${value}`) }))]} />
              </LiveFilterForm>
            </FilterBar>
            {!listed.length ? <p className="text-sm text-text-secondary">{t("map.none")}</p> : (
              <Table aria-label={t("map.title")}>
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">{t("analysis.question")}</TableHead>
                    <TableHead scope="col">{t("map.website")}</TableHead>
                    <TableHead scope="col" className="hidden text-right @lg:table-cell">{t("map.assistants")}</TableHead>
                    {!!google?.topics.size && <TableHead scope="col" className="hidden @3xl:table-cell">{t("map.google")}</TableHead>}
                    <TableHead scope="col" className="hidden @xl:table-cell">{t("map.task")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {listed.map((one) => (
                    <TableRow key={one.id} className="relative">
                      <TableCell className="min-w-40 whitespace-normal">
                        <Link id={`read-topic-${one.id}`} href={address({ ...view, topic: one.id })} scroll={false} lang={lang} className="font-medium underline-offset-4 outline-offset-2 [overflow-wrap:anywhere] after:absolute after:inset-0 hover:underline focus-visible:underline">{one.question}</Link>
                        <span className="block text-xs text-muted-foreground">{t(`questions.subjects.${one.subject}`)}{one.article && <> · {t("map.article")}: {one.article.word}</>}</span>
                      </TableCell>
                      <TableCell><Badge variant={one.state ? MARK[one.state] : "neutral"}>{websiteText(one, t)}</Badge></TableCell>
                      <TableCell className="hidden text-right @lg:table-cell">{one.asked?.ours.of ? t("analysis.fraction", one.asked.ours) : <span className="text-xs text-muted-foreground">{oursText(one, t)}</span>}</TableCell>
                      {!!google?.topics.size && <TableCell className="hidden whitespace-normal @3xl:table-cell">{one.google ?? <Dash means={t("map.noPhrase")} />}</TableCell>}
                      <TableCell className="hidden @xl:table-cell">{one.task ? <TaskLink siteId={id} row={one} t={t} /> : <Dash means={t("audit.nothing")} />}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            <ShowMore href={address({ ...view, show: shown.show + 1 })} next={here[listed.length] && `read-topic-${here[listed.length].id}`}>{t("map.more", { count: here.length - listed.length })}</ShowMore>
          </div>
        )}
      </div>
      {end}
      {!other && (
        <WhereFrom>
          <p>{measured ? t("map.asked", { when: day(measured.at) }) : t("map.notAsked")}</p>
          {notChecked && totals.length > 0 && <p>{notChecked} {format.list(subjects.flatMap((one) => { const count = unchecked.filter(({ subject }) => subject === one).length; return count ? [t("questions.basketTotal", { name: t(`questions.subjects.${one}`), count })] : []; }))}</p>}
          <Facts items={columns.map((metric) => ({ key: metric, label: t(`metrics.${metric}.name`), value: <>{t(`metrics.${metric}.what`)} <FigureLink metric={metric} href={address({ ...view, figure: metric })} /></>, wide: true }))} />
        </WhereFrom>
      )}
      {shown.figure && <MapFigure metric={shown.figure} rows={rows} href={(topic) => address({ ...view, topic })} measured={shown.figure === "topic_in_google" ? (google?.measured ?? null) : shown.figure === "questions_answered" ? (held && day(held.at)) : (measured && day(measured.at))} back={address(view)} lang={lang} t={t} />}
      {opened && (
        <AddressSheet key={opened.id} id={`topic-${opened.id}`} list={LIST} name={opened.question} title={<span lang={lang}>{opened.question}</span>} about={t("map.about", { subject: t(`questions.subjects.${opened.subject}`) })} back={address(view)}>
          <TopicSheet siteId={id} row={opened} lang={lang} timeZone={timeZone} t={t} format={format} start={!opened.aside && opened.state !== "yes" && articles?.start(opened.id)} />
        </AddressSheet>
      )}
    </>
  );
}

/** Nothing stands here, which a screen reader hears in words. */
const Dash = ({ means }: { means: string }) => <><span aria-hidden className="text-muted-foreground">—</span><span className="sr-only">{means}</span></>;

/** What the website does with a question; one set aside is not held against it. */
export const websiteText = ({ state, aside }: Pick<MapRow, "state" | "aside">, t: T) => (aside ? t("map.aside") : t(`audit.questions.${state ?? "unknown"}`));
/** A count says what it is counted from; a question nobody asked is "not measured", and an answer nobody read is no data. */
const vacantText = ({ asked }: MapRow, t: T) => (!asked ? t("map.notMeasured") : !asked.vacant ? t("analysis.value.apart") : asked.vacant.of ? t("map.answers", asked.vacant) : t("audit.noData"));
export const oursText = ({ asked }: MapRow, t: T) => (!asked ? t("map.notMeasured") : asked.ours.of ? t("map.answers", asked.ours) : t("audit.noData"));

const Meaning = ({ metric, t }: { metric: "answers_vacant" | "question_ours" | "others_cited" | "phrase_demand" | "topic_in_google"; t: T }) => <span className="block text-xs text-muted-foreground">{t(`metrics.${metric}.what`)}</span>;

const TaskLink = ({ siteId, row: { task, question }, t }: { siteId: string; row: Row; t: T }) => (
  <Link href={`/sites/${siteId}/tasks/${task!.id}`} className="relative z-1 inline-flex min-h-6 items-center underline underline-offset-4">{t(`tasks.state.${task!.state}`)}<span className="sr-only">: {question}</span></Link>
);

/** One column of the map with every question behind it. The website is held against all of them, the assistants are asked only those of the set. */
function MapFigure({ metric, rows, href, measured, back, lang, t }: { metric: "questions_answered" | "answers_vacant" | "question_ours" | "others_cited" | "topic_in_google"; rows: Row[]; href: (topic: string) => string; measured: string | null; back: string; lang: string | undefined; t: T }) {
  const isWebsite = metric === "questions_answered";
  const here = rows.filter(({ state, asked, google }) => (isWebsite ? state : metric === "topic_in_google" ? google : metric === "answers_vacant" ? asked?.vacant : asked));
  const others = ({ asked }: Row) => (!asked!.answers.length ? t("audit.noData") : asked!.instead.length ? asked!.instead.map(({ host, answers }) => `${host}: ${t("audit.of", { count: answers, all: asked!.answers.length })}`).join(", ") : t("audit.nothing"));
  return (
    <FigureSheet metric={metric} value={isWebsite && here.length ? t("audit.of", { count: here.filter(({ state }) => state === "yes").length, all: here.length }) : undefined} of={t(isWebsite ? "figure.checkedQuestions" : metric === "topic_in_google" ? "figure.questionsWithPhrases" : "figure.askedQuestions", { count: here.length, all: isWebsite ? rows.filter(({ aside }) => !aside).length : rows.length })} measured={measured} back={back}>
      {!here.length ? <p className="text-sm text-text-secondary">{t("audit.noData")}</p> : (
        <ul className="grid">
          {here.map((one) => (
            <li key={one.id} className="grid gap-1 border-b border-border py-2 text-sm [overflow-wrap:anywhere]">
              <Link href={href(one.id)} scroll={false} lang={lang} className="underline underline-offset-4">{one.question}</Link>
              <span className="tabular-nums">{isWebsite ? t(`audit.questions.${one.state!}`) : metric === "topic_in_google" ? one.google : metric === "answers_vacant" ? vacantText(one, t) : metric === "question_ours" ? oursText(one, t) : others(one)}</span>
            </li>
          ))}
        </ul>
      )}
    </FigureSheet>
  );
}

function TopicSheet({ siteId, row, lang, timeZone, t, format, start }: { siteId: string; row: Row; lang: string | undefined; timeZone: string; t: T; format: Format; /** Begins an article about it. */ start?: ReactNode }) {
  const { state, quote, missing, page, demand, asked, task, google, article } = row;
  return (
    <>
      <section className="grid justify-items-start gap-2 text-sm [overflow-wrap:anywhere]">
        <h3 className="font-medium">{t("map.website")}</h3>
        <Badge variant={state ? MARK[state] : "neutral"}>{websiteText(row, t)}</Badge>
        {page && <Link href={`/sites/${siteId}/questions?${new URLSearchParams({ page })}`} scroll={false} className="underline underline-offset-4">{page === "/" ? t("audit.home") : page}</Link>}
        {quote && <q lang={lang} className="text-text-secondary">{quote}</q>}
        {missing && <p>{t("audit.questions.missing")} {missing === "no_fact" || missing === "buried" ? t(`audit.questions.${missing}`) : <span lang={lang}>{missing}</span>}</p>}
        {article ? <p>{t("map.article")}: <Link href={article.href} className="underline underline-offset-4">{article.word}</Link></p> : start}
      </section>
      <Facts
        items={[
          { key: "demand", label: t("metrics.phrase_demand.name"), value: demand ? <>{format.number(demand.median)}<span className="block text-xs text-muted-foreground">{t("map.demandOf", { phrase: demand.phrase, months: demand.months, when: format.dateTime(new Date(demand.at), { dateStyle: "medium", timeZone }) })}</span><Meaning metric="phrase_demand" t={t} /></> : t("audit.noData"), wide: true },
          ...(google ? [{ key: "google", label: t("metrics.topic_in_google.name"), value: <>{google}<Meaning metric="topic_in_google" t={t} /></>, wide: true }] : []),
          { key: "vacant", label: t("metrics.answers_vacant.name"), value: <>{vacantText(row, t)}{asked?.vacant && <Meaning metric="answers_vacant" t={t} />}</>, wide: true },
          { key: "ours", label: t("metrics.question_ours.name"), value: <>{oursText(row, t)}<Meaning metric="question_ours" t={t} /></>, wide: true },
          { key: "task", label: t("map.task"), value: task ? <Badge variant={TASK[task.state]}><TaskLink siteId={siteId} row={row} t={t} /></Badge> : t("audit.nothing") },
        ]}
      />
      <section className="grid gap-2 text-sm">
        <h3 className="font-medium">{t("metrics.others_cited.name")}</h3>
        <Meaning metric="others_cited" t={t} />
        {!asked ? <p className="text-text-secondary">{t("map.notMeasured")}</p> : !asked.answers.length ? <p className="text-text-secondary">{t("audit.noData")}</p> : asked.instead.length ? (
          <Ledger label={t("metrics.others_cited.name")} rows={asked.instead.map(({ host, answers }) => ({ key: host, label: <span className="[overflow-wrap:anywhere]">{host}</span>, value: t("map.answers", { hits: answers, of: asked.answers.length }) }))} />
        ) : <p>{t("map.nobodyCited", { count: asked.answers.length })}</p>}
      </section>
      {asked && asked.answers.length > 0 && (
        <section className="grid gap-2 text-sm">
          <h3 className="font-medium">{t("site.tabs.answers")}</h3>
          <ul className="grid gap-1.5">
            {asked.answers.map((one) => <li key={one.id}><Link href={`/sites/${siteId}/ai/answers?answer=${one.id}`} className="underline underline-offset-4">{t(`answers.platform.${one.platform}`)}, {t("analysis.answerNumber", { number: one.repetition })}</Link></li>)}
          </ul>
        </section>
      )}
    </>
  );
}
