import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { z } from "zod";
import { Facts } from "@/components/facts";
import { FilterBar } from "@/components/filter-bar";
import { Gauge } from "@/components/gauge";
import { Ledger } from "@/components/ledger";
import { LiveFilterForm } from "@/components/live-filter-form";
import { Panel } from "@/components/panel";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { withoutQueryValues } from "@/platform/db/client";
import { SUBJECTS } from "@/platform/db/question-kinds";
import type { TaskState } from "@/platform/db/schema";
import { AddressSheet } from "@/platform/shell/address-sheet";
import { FigureLink, FigureSheet } from "@/platform/shell/figure-sheet";
import { answeredBySubject, inOrder, type MapRow, type MapTopic, onMap } from "../question-map";
import { mapOf } from "../read";
import type { Format, T } from "./guide-text";
import { STATE as TASK } from "./task-page";

const AT_ONCE = 20;
const LIST = "question-map";
/** The address is typed by anybody: what it does not say well is as if it said nothing. */
const SHOWN = z.object({ subject: z.enum(SUBJECTS).optional().catch(undefined), show: z.coerce.number().int().min(1).max(150).catch(1), topic: z.uuid().optional().catch(undefined), figure: z.enum(["questions_answered", "answers_vacant", "question_ours", "others_cited", "topic_in_google"]).optional().catch(undefined) });
export const MARK = { yes: "success", partly: "warning", no: "danger" } as const;

type Row = MapRow & { quote: string | null; missing: string | null; page: string | null; task: { id: string; state: TaskState } | null; /** Where its phrases stand in Google, in words. Null: none is followed. */ google: string | null };

/** Every known question of customers beside what the website and the assistants do with it. Nothing before a measurement held one of them against anything. */
export async function QuestionMap({ id, topics, search, google }: { id: string; topics: MapTopic[]; search: Record<string, string | string[] | undefined>; /** What another feature says of Google, by topic. */ google?: { measured: string | null; topics: ReadonlyMap<string, string> } }) {
  const shown = SHOWN.parse(search);
  const [t, format, now] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(mapOf(id))]);
  if (!now || !topics.length || (!now.held && !now.measured)) return null;
  const { about: { timeZone, language }, held, measured, answered, asked, tasks } = now;
  const lang = language ?? undefined;
  const rows = inOrder(onMap(topics, asked).map((topic): Row => {
    const { state = null, quote = null, missing = null, page = null } = (!topic.aside && answered.get(topic.id)) || {};
    return { ...topic, state, quote, missing, page, asked: asked.get(topic.id) ?? null, task: tasks.get(topic.id) ?? null, google: google?.topics.get(topic.id) ?? null };
  }));
  const here = rows.filter(({ subject }) => !shown.subject || subject === shown.subject);
  const listed = here.slice(0, AT_ONCE * shown.show);
  const opened = rows.find((one) => one.id === shown.topic);
  const address = (to: Record<string, string | number | undefined>) => {
    const query = new URLSearchParams(Object.entries(to).flatMap(([name, value]) => (value && value !== 1 ? [[name, `${value}`]] : []))).toString();
    return `/sites/${id}/questions${query ? `?${query}` : ""}`;
  };
  const view = { subject: shown.subject, show: shown.show };
  const day = (at: Date) => format.dateTime(at, { dateStyle: "long", timeZone });
  const subjects = SUBJECTS.filter((one) => rows.some(({ subject }) => subject === one));
  const totals = answeredBySubject(rows);
  const counted = (metric: NonNullable<typeof shown.figure>) => <span className="block font-normal"><FigureLink metric={metric} href={address({ ...view, figure: metric })} /></span>;
  const word = (one: Row) => <Badge variant={one.state ? MARK[one.state] : "neutral"}>{websiteText(one, t)}</Badge>;
  return (
    <Panel variant="plain" title={<span id={LIST} tabIndex={-1}>{t("map.title")}</span>} description={[held ? t("map.held", { when: day(held.at) }) : t("map.notHeld"), measured ? t("map.asked", { when: day(measured.at) }) : t("map.notAsked")].join(" ")} data-testid="question-map">
      <div className="grid min-w-0 gap-6">
        {totals.length > 0 && (
          <section className="grid max-w-2xl gap-2">
            <h3 className="text-sm font-medium">{t("map.totals")}</h3>
            <p className="text-xs text-muted-foreground">{counted("questions_answered")}</p>
            {/* The same mark as the recommendations by question: each topic against its own number of questions. */}
            <ul aria-label={t("map.totals")} className="grid gap-3">
              {totals.map(({ subject, hits, of, open }) => (
                <li key={subject} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 text-sm">
                  <span className="first-letter:uppercase">{t(`questions.subjects.${subject}`)}</span>
                  <span className="tabular-nums">{t("audit.of", { count: hits, all: of })}</span>
                  {open > 0 && <span className="col-span-2 text-xs text-muted-foreground">{t("audit.questions.notChecked", { count: open })}</span>}
                  <Gauge value={hits} of={of} className="col-span-2" />
                </li>
              ))}
            </ul>
          </section>
        )}
        <div className="grid min-w-0 gap-3">
          <FilterBar chips={shown.subject ? [{ key: "subject", label: t(`questions.subjects.${shown.subject}`), removeHref: address({}), removeLabel: t(`questions.subjects.${shown.subject}`) }] : []}>
            <LiveFilterForm className="grid gap-1.5 sm:w-72">
              <Label htmlFor="subject">{t("map.subject")}</Label>
              <Select id="subject" name="subject" defaultValue={shown.subject ?? ""} markActive options={[{ value: "", label: t("map.all") }, ...subjects.map((value) => ({ value, label: t(`questions.subjects.${value}`) }))]} />
            </LiveFilterForm>
          </FilterBar>
          {!listed.length ? <p className="text-sm text-text-secondary">{t("map.none")}</p> : (
            <Table aria-label={t("map.title")}>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{t("analysis.question")}</TableHead>
                  <TableHead scope="col" className="whitespace-normal">{t("map.website")}</TableHead>
                  <TableHead scope="col" className="hidden text-right whitespace-normal @lg:table-cell">{t("metrics.phrase_demand.name")}</TableHead>
                  {!!google?.topics.size && <TableHead scope="col" className="hidden whitespace-normal @xl:table-cell">{t("metrics.topic_in_google.name")}{counted("topic_in_google")}</TableHead>}
                  <TableHead scope="col" className="hidden whitespace-normal @2xl:table-cell">{t("metrics.answers_vacant.name")}{counted("answers_vacant")}</TableHead>
                  <TableHead scope="col" className="hidden whitespace-normal @3xl:table-cell">{t("metrics.question_ours.name")}{counted("question_ours")}</TableHead>
                  <TableHead scope="col" className="hidden whitespace-normal @4xl:table-cell">{t("metrics.others_cited.name")}{counted("others_cited")}</TableHead>
                  <TableHead scope="col" className="hidden @lg:table-cell">{t("map.task")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {listed.map((one) => (
                  <TableRow key={one.id}>
                    <TableCell className="min-w-40 whitespace-normal">
                      <Link id={`read-topic-${one.id}`} href={address({ ...view, topic: one.id })} scroll={false} lang={lang} className="inline-flex min-h-6 items-center underline underline-offset-4 [overflow-wrap:anywhere]">{one.question}</Link>
                      <span className="block text-xs text-muted-foreground">{t(`questions.subjects.${one.subject}`)}</span>
                    </TableCell>
                    <TableCell>{word(one)}</TableCell>
                    <TableCell className="hidden text-right @lg:table-cell">{one.demand ? format.number(one.demand.median) : t("audit.noData")}</TableCell>
                    {!!google?.topics.size && <TableCell className="hidden whitespace-normal @xl:table-cell">{one.google ?? t("map.noPhrase")}</TableCell>}
                    <TableCell className="hidden whitespace-normal @2xl:table-cell">{vacantText(one, t)}</TableCell>
                    <TableCell className="hidden whitespace-normal @3xl:table-cell">{oursText(one, t)}</TableCell>
                    <TableCell className="hidden whitespace-normal break-words @4xl:table-cell">{!one.asked ? t("map.notMeasured") : !one.asked.answers.length ? t("audit.noData") : one.asked.instead[0] ? `${one.asked.instead[0].host}: ${t("audit.of", { count: one.asked.instead[0].answers, all: one.asked.answers.length })}` : t("audit.nothing")}</TableCell>
                    <TableCell className="hidden @lg:table-cell">{one.task ? <TaskLink siteId={id} row={one} t={t} /> : t("audit.nothing")}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          {here.length > listed.length && <Link href={address({ ...view, show: shown.show + 1 })} scroll={false} className={`${buttonVariants({ variant: "secondary" })} justify-self-start`}>{t("map.more", { count: here.length - listed.length })}</Link>}
        </div>
      </div>
      {shown.figure && <MapFigure metric={shown.figure} rows={rows} href={(topic) => address({ ...view, topic })} measured={shown.figure === "topic_in_google" ? (google?.measured ?? null) : shown.figure === "questions_answered" ? (held && day(held.at)) : (measured && day(measured.at))} back={address(view)} lang={lang} t={t} />}
      {opened && (
        <AddressSheet key={opened.id} id={`topic-${opened.id}`} list={LIST} name={opened.question} title={<span lang={lang}>{opened.question}</span>} about={t("map.about", { subject: t(`questions.subjects.${opened.subject}`) })} back={address(view)}>
          <TopicSheet siteId={id} row={opened} lang={lang} timeZone={timeZone} t={t} format={format} />
        </AddressSheet>
      )}
    </Panel>
  );
}

/** What the website does with a question; one set aside is not held against it. */
export const websiteText = ({ state, aside }: Pick<MapRow, "state" | "aside">, t: T) => (aside ? t("map.aside") : t(`audit.questions.${state ?? "unknown"}`));
/** A count says what it is counted from; a question nobody asked is "not measured", and an answer nobody read is no data. */
const vacantText = ({ asked }: MapRow, t: T) => (!asked ? t("map.notMeasured") : !asked.vacant ? t("analysis.value.apart") : asked.vacant.of ? t("map.answers", asked.vacant) : t("audit.noData"));
export const oursText = ({ asked }: MapRow, t: T) => (!asked ? t("map.notMeasured") : asked.ours.of ? t("map.answers", asked.ours) : t("audit.noData"));

const Meaning = ({ metric, t }: { metric: "answers_vacant" | "question_ours" | "others_cited" | "phrase_demand" | "topic_in_google"; t: T }) => <span className="block text-xs text-muted-foreground">{t(`metrics.${metric}.what`)}</span>;

const TaskLink = ({ siteId, row: { task, question }, t }: { siteId: string; row: Row; t: T }) => (
  <Link href={`/sites/${siteId}/tasks/${task!.id}`} className="inline-flex min-h-6 items-center underline underline-offset-4">{t(`tasks.state.${task!.state}`)}<span className="sr-only">: {question}</span></Link>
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

function TopicSheet({ siteId, row, lang, timeZone, t, format }: { siteId: string; row: Row; lang: string | undefined; timeZone: string; t: T; format: Format }) {
  const { state, quote, missing, page, demand, asked, task, google } = row;
  return (
    <>
      <section className="grid justify-items-start gap-2 text-sm [overflow-wrap:anywhere]">
        <h3 className="font-medium">{t("map.website")}</h3>
        <Badge variant={state ? MARK[state] : "neutral"}>{websiteText(row, t)}</Badge>
        {page && <Link href={`/sites/${siteId}/questions?${new URLSearchParams({ page })}`} scroll={false} className="underline underline-offset-4">{page === "/" ? t("audit.home") : page}</Link>}
        {quote && <q lang={lang} className="text-text-secondary">{quote}</q>}
        {missing && <p>{t("audit.questions.missing")} {missing === "no_fact" || missing === "buried" ? t(`audit.questions.${missing}`) : <span lang={lang}>{missing}</span>}</p>}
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
