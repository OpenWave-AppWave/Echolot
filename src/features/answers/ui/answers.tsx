import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { z } from "zod";
import { EmptyState } from "@/components/empty-state";
import { LiveFilterForm } from "@/components/live-filter-form";
import { Panel } from "@/components/panel";
import { TideProgress } from "@/components/tide-progress";
import { TimelineList } from "@/components/timeline-list";
import { buttonVariants } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { type Platform, PLATFORMS } from "@/platform/db/answer-kinds";
import { withoutQueryValues } from "@/platform/db/client";
import type { RunKind } from "@/platform/db/schema";
import { code } from "@/platform/db/question-kinds";
import { reasonText } from "@/platform/providers/reasons";
import { answerNow } from "../analysis/judged";
import { timesOf } from "../coverage";
import { answersOf, lastMeasured, type Measured, oneAnswer, siteNow } from "../reports";
import { AddressSheet } from "@/platform/shell/address-sheet";
import { Evidence } from "./evidence";
import { Reading } from "./reading";

const PAGE = 50;
/** The address is typed by anybody: what it does not say well is as if it said nothing. */
const SHOWN = z.object({ platform: z.enum(PLATFORMS).optional().catch(undefined), show: z.coerce.number().int().min(1).max(20).catch(1), answer: z.uuid().optional().catch(undefined) });
const MARK = { valid: "success", none: "neutral", error: "danger" } as const;

/** What the assistants answered in the last measurement: how much of it is there, and each answer with its evidence. */
export async function Answers({ id, search, nextStep }: { id: string; search: Record<string, string | string[] | undefined>; /** What comes next on the way of the site. */ nextStep: ReactNode }) {
  if (!z.uuid().safeParse(id).success) notFound();
  const shown = SHOWN.parse(search);
  const [t, format, site, measured, opened] = await Promise.all([getTranslations(), getFormatter(), siteNow(id), withoutQueryValues(lastMeasured(id)), shown.answer ? withoutQueryValues(oneAnswer(id, shown.answer)) : null]);
  if (!site) notFound();
  const { timeZone } = site;
  const read = opened?.state === "valid" ? await withoutQueryValues(answerNow(id, opened.id, opened.runId)) : null;
  const address = (to: { platform?: Platform; show?: number; answer?: string }) => {
    const query = new URLSearchParams(Object.entries(to).flatMap(([name, value]) => (value && value !== 1 ? [[name, `${value}`]] : []))).toString();
    return `/sites/${id}/answers${query ? `?${query}` : ""}`;
  };
  const here = { platform: shown.platform, show: shown.show };
  const sheet = opened && (
    <AddressSheet key={opened.id} id={opened.id} name={`${code(opened.position)} ${opened.question}`} title={<>{code(opened.position)} <span lang={opened.language}>{opened.question}</span></>} about={aboutOf(t, opened, opened.runKind)} back={address(here)}>
      {read && <Reading siteId={id} answer={read} timeZone={timeZone} language={opened.language} about={aboutOf(t, opened, opened.runKind)} />}
      <Evidence answer={opened} timeZone={timeZone} />
    </AddressSheet>
  );
  if (!measured)
    return (
      <div className="grid w-full max-w-work gap-10">
        {nextStep}
        <div id="answers-list" tabIndex={-1}>
          <EmptyState title={t("answers.title")} description={t("answers.help")} />
        </div>
        {sheet}
      </div>
    );

  const { run, version, steps, works, platforms } = measured;
  const asked = platforms.filter(({ plan }) => plan?.state !== "not_asked");
  // A platform that is not asked has no list of its own.
  const platform = asked.find((one) => one.platform === shown.platform)?.platform;
  const { rows, more } = await withoutQueryValues(answersOf(run.id, platform, PAGE * shown.show));
  const [total, collected] = [asked.reduce((sum, one) => sum + one.asked, 0), asked.reduce((sum, one) => sum + one.valid + one.none.length, 0)];
  const incomplete = asked.filter(({ missing }) => missing.length).map((one) => t(`answers.platform.${one.platform}`));
  const outcome = incomplete.length ? t("answers.some", { done: collected, total, platforms: format.list(incomplete) }) : t("answers.allCollected", { total });
  const prepared = steps.find(({ key }) => key === "prepare_answers")?.status === "done";
  // A step that waits needs a person: a tool is not connected or was stopped.
  const held = works && steps.some(({ status }) => status === "waiting");
  const day = (at: Date) => format.dateTime(at, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone });
  return (
    <div className="grid w-full max-w-work min-w-0 gap-10">
      {nextStep}
      <div className="grid gap-1">
        <h2 className="text-base font-medium first-letter:uppercase">{t("answers.run", { kind: t(`runs.kinds.${run.kind}`), when: format.dateTime(run.createdAt, { dateStyle: "long", timeZone }) })}</h2>
        <p className="text-sm text-text-secondary">{[...(works ? [] : [...(run.status === "failed" ? [t("answers.stopped")] : []), outcome]), t("answers.version", { version })].join(" ")}</p>
      </div>
      {held ? <p className="max-w-2xl text-sm">{t("answers.held")}</p> : works && <TideProgress label={t(prepared ? "answers.asking" : "answers.starting")} value={prepared ? collected : undefined} of={prepared ? total : undefined} figure={prepared ? t("answers.collected", { done: collected, total }) : undefined} expect={t("answers.expect")} />}
      <Panel variant="plain" title={t("answers.platforms")} description={`${t("metrics.answers_collected.what")} ${t("answers.noMemory")}`}>
        <ul className="grid" data-testid="platforms">
          {platforms.map((one) => (
            <PlatformRow key={one.platform} one={one} works={works} kind={run.kind} t={t} />
          ))}
        </ul>
      </Panel>
      <Panel variant="plain" title={<span id="answers-list" tabIndex={-1}>{t("answers.list")}</span>} description={t("answers.listHelp")}>
        <div className="grid min-w-0 gap-5">
          <LiveFilterForm className="grid gap-1.5 sm:w-72">
            <Label htmlFor="platform">{t("answers.filter")}</Label>
            <Select id="platform" name="platform" defaultValue={platform ?? ""} markActive options={[{ value: "", label: t("answers.all") }, ...asked.map((one) => ({ value: one.platform, label: t(`answers.platform.${one.platform}`) }))]} />
          </LiveFilterForm>
          {rows.length ? (
            <TimelineList
              label={t("answers.list")}
              items={rows.map((row) => ({
                id: row.id,
                at: row.answeredAt.toISOString(),
                time: day(row.answeredAt),
                marker: MARK[row.state],
                title: <span className="font-medium [overflow-wrap:anywhere]">{code(row.position)} <span lang={site.language ?? undefined}>{row.question}</span></span>,
                children: (
                  <div className="flex items-start justify-between gap-4">
                    <p className="min-w-0 text-sm text-text-secondary">
                      {aboutOf(t, row, run.kind)}
                      {row.state !== "valid" && <span className="block text-foreground">{row.state === "none" ? t("answers.state.none") : t("answers.state.error", { reason: reasonText(t, row.reason) })}</span>}
                    </p>
                    <Link id={`read-${row.id}`} href={address({ ...here, answer: row.id })} scroll={false} aria-label={t("answers.read", { question: code(row.position), platform: aboutOf(t, row, run.kind) })} className={buttonVariants({ size: "sm", variant: "secondary" })}>
                      {t("answers.readShort")}
                    </Link>
                  </div>
                ),
              }))}
            />
          ) : (
            <p className="text-sm text-text-secondary">{t(works ? "answers.none" : "answers.noneEnded")}</p>
          )}
          {more && shown.show < 20 && <Link href={address({ ...here, show: shown.show + 1 })} scroll={false} className={`${buttonVariants({ variant: "secondary" })} justify-self-start`}>{t("answers.more")}</Link>}
        </div>
      </Panel>
      {sheet}
    </div>
  );
}

type T = Awaited<ReturnType<typeof getTranslations<never>>>;
type Row = Awaited<ReturnType<typeof answersOf>>["rows"][number];

/** Which answer to the same question it is, when the question is asked more than once. */
const timeOf = (t: T, { basket, repetition }: Pick<Row, "basket" | "repetition">, kind: RunKind) => (timesOf(basket, kind) > 1 ? [t("answers.time", { repetition, times: timesOf(basket, kind) })] : []);
const aboutOf = (t: T, row: Pick<Row, "platform" | "basket" | "repetition" | "attempt">, kind: RunKind) =>
  [t(`answers.platform.${row.platform}`), t(`questions.baskets.${row.basket}`), ...timeOf(t, row, kind), ...(row.attempt > 1 ? [t("answers.second")] : [])].join(", ");

/** What a platform still owes and what it will not give any more. While it works, what is not there yet is not missing. */
function standing({ missing, step }: Measured["platforms"][number], works: boolean) {
  const over = !works || step?.status === "failed" || step?.status === "done";
  const lost = over ? missing : missing.filter(({ reason }) => reason);
  return { lost, waiting: missing.length - lost.length };
}

/** What one platform gave. */
function PlatformRow({ one, works, kind, t }: { one: Measured["platforms"][number]; works: boolean; kind: RunKind; t: T }) {
  const { platform, asked, valid, none, plan, step } = one;
  const { lost, waiting } = standing(one, works);
  const notAsked = plan?.state === "not_asked";
  return (
    <li className="grid gap-x-6 gap-y-1 border-b border-border py-3 @2xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
      <div className="grid content-start">
        <h3 className="text-sm font-medium">{t(`answers.platform.${platform}`)}</h3>
        {plan?.model && <p className="text-xs text-muted-foreground">{plan.model}</p>}
      </div>
      <div className="grid content-start gap-1 text-sm">
        {notAsked ? (
          <p>{t("answers.notAsked", { reason: reasonText(t, plan.reason) })}</p>
        ) : (
          <>
            <p className="tabular-nums">{t("answers.collected", { done: valid + none.length, total: asked })}</p>
            {none.length > 0 && <p className="text-text-secondary">{t("answers.overviewNone", { count: none.length })}</p>}
            {step?.status === "failed" && step.errorCode && step.errorCode !== "incomplete" && <p className="text-destructive">{reasonText(t, step.errorCode)}</p>}
            {waiting > 0 && <p className="text-text-secondary">{t("answers.waiting", { count: waiting })}</p>}
            {lost.length > 0 && (
              <details>
                <summary className="w-fit cursor-pointer">{t("answers.missing", { count: lost.length })}</summary>
                <ul className="grid gap-1 pt-1 text-text-secondary">
                  {lost.map((ask) => (
                    <li key={`${ask.id}-${ask.repetition}`}>{t("answers.missingOne", { question: [code(ask.position), ...timeOf(t, ask, kind)].join(", "), reason: ask.reason ? reasonText(t, ask.reason) : t("answers.noReason") })}</li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
      </div>
    </li>
  );
}
