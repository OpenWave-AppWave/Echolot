import { cn } from "cn";
import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { Fragment } from "react";
import { LinkChip } from "@/components/link-chip";
import { Panel } from "@/components/panel";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Compared } from "@/lib/comparison";
import { LEVELS } from "@/lib/comparison";
import { loose } from "@/lib/text";
import { reasonText } from "@/platform/providers/reasons";
import { MovedWord, spreadText } from "@/platform/shell/moved";
import type { FigureName } from "../analysis/figures";
import { type Analysis, cellOf, type Claim } from "../analysis/page";
import { ASKING } from "../platforms";
import type { T } from "./analysis";
import { DecidedBy, Said, VerdictBadge } from "./reading";
import { analysisNow, isRead } from "./now";
import { Amount, cellText } from "./recommended";
import { DOMAINS, kindOf } from "./sources";

// What the report of one measurement says of the answers. It is read and printed: nothing is corrected here.

/** Whether the firm is recommended comes first; that it is only named says less. */
const ORDER: FigureName[] = ["answers_recommended", "answers_first", "share_of_voice", "facts_correct", "own_cited", "titles_fresh", "models_remember", "answers_vacant", "buying_presence", "brand_presence"];

/** Whom the answers of one field recommend beside us, each with the answers that do. */
function othersIn(here: Analysis["report"]["answers"], t: T): string {
  const read = here.filter(({ outcome }) => outcome.standing !== "unread" && outcome.standing !== "refused");
  if (!read.length) return t("audit.noData");
  const names = read.flatMap(({ outcome: { list, place } }) => [...new Map(list.filter((_, i) => i + 1 !== place).map((name) => [loose(name), name])).values()]);
  const by = [...Map.groupBy(names, loose).values()].sort((a, b) => b.length - a.length);
  return by.length ? by.map((same) => `${same[0]}: ${t("analysis.fraction", { hits: same.length, of: read.length })}`).join(", ") : t(read.some(({ outcome }) => outcome.recommended) ? "report.nobodyElse" : "report.nobody");
}

/** How far the answers go with the firm, then and now, and what of the two measurements is compared. */
function Levels({ compared, t }: { compared: Compared; t: T }) {
  if (compared.state !== "ok") return <p className="max-w-[56ch] text-sm">{t(`compared.not.${compared.state}`)}</p>;
  const spread = spreadText(compared.figures.map(({ noise }) => noise));
  return (
    <div className="grid gap-2">
      <Table aria-label={t("report.cycle.change")}>
        <TableBody>
          {LEVELS.map((level) => (
            <TableRow key={level}>
              <TableHead scope="row" className="h-auto py-2 text-sm font-normal whitespace-normal text-foreground">{t(`compared.level.${level}`)}</TableHead>
              <TableCell className="h-auto py-2 whitespace-normal">{compared.levels[level].then.of && compared.levels[level].now.of ? <MovedWord moved={compared.levels[level]} against="zero" /> : t("audit.noData")}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="max-w-[56ch] text-xs text-muted-foreground">{t("compared.pairs", compared.pairs)} {spread === null ? t("compared.noNoise") : t("compared.noise", { points: spread })}</p>
    </div>
  );
}

/** The figures, then every question on every platform that searches the web. `compared`: with point zero, for a measurement that came after it. */
export async function ReportAnswers({ compared, data: { figures, measured, report: { chosen, answers, us } } }: { data: Analysis; compared?: Compared }) {
  const [t, format] = await Promise.all([getTranslations(), getFormatter()]);
  const isRead = !!chosen && chosen.read > chosen.failed;
  const moved = compared?.state === "ok" ? compared.figures : null;
  /** The one figure that a question of its kind is about. */
  const movedIn = (text: string, basket: string) => (compared?.state === "ok" ? compared.questions.find(({ question }) => question === text)?.figures.find(({ metric, basis }) => basis === "searched" && metric === (basket === "brand" ? "brand_presence" : "answers_recommended")) : undefined);
  const platforms = measured.platforms.filter(({ platform, plan }) => !ASKING[platform].memory && plan?.state !== "not_asked");
  const asked = [...answers.map(({ questionId, position, question, basket }) => ({ id: questionId, position, text: question, basket })), ...platforms.flatMap(({ missing }) => missing)];
  const questions = [...new Map(asked.map(({ id, position, text, basket }) => [id, { id, position, text, basket }])).values()].sort((a, b) => a.position - b.position);
  return (
    <Panel variant="plain" title={t("report.answers")} description={t("report.answersHelp")} data-testid="report-answers">
      <div className="grid min-w-0 gap-8">
        {!isRead ? <p className="text-sm">{t(answers.length ? "analysis.notReadAll" : "analysis.noAnswers")}</p> : (
          <>
            {chosen.valid > chosen.read - chosen.failed && <p className="max-w-[56ch] text-sm">{t("report.partlyRead", { done: chosen.read - chosen.failed, total: chosen.valid })}</p>}
            {compared && <Levels compared={compared} t={t} />}
            <ul className="grid">
              {ORDER.flatMap((name) => figures.find((one) => one.name === name) ?? []).map(({ name, searched, memory }) => (
                <li key={name} className={cn("grid gap-x-6 gap-y-2 break-inside-avoid border-b border-border py-3", moved ? "@2xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)]" : "@2xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)]")}>
                  <div className="grid content-start">
                    <h3 className="text-sm font-medium">{t(`metrics.${name}.name`)}</h3>
                    <p className="text-xs text-muted-foreground">{t(`metrics.${name}.what`)}</p>
                  </div>
                  {searched.state !== "apart" && <Amount label={t("analysis.searched")} value={searched} t={t} format={format} />}
                  {memory.state !== "apart" && <Amount label={t("analysis.memory")} value={memory} t={t} format={format} />}
                  {moved && (
                    <div className="grid content-start gap-1 @2xl:col-start-4">
                      {moved.filter(({ metric }) => metric === name).map((one) => (
                        <div key={one.basis}>
                          <span className="block text-xs text-muted-foreground">{t(`analysis.${one.basis}`)}</span>
                          {one.then.of && one.now.of ? <MovedWord moved={one} against="zero" /> : <span className="text-sm text-text-secondary">{t("audit.noData")}</span>}
                        </div>
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
        {questions.length > 0 && platforms.length > 0 && (
          <Table aria-label={t("report.byPlatform")}>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">{t("report.platform")}</TableHead>
                <TableHead scope="col" className="whitespace-normal">{t("report.present")}</TableHead>
                <TableHead scope="col" className="whitespace-normal">{t("report.instead")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {questions.map((one) => (
                <Fragment key={one.id}>
                  <TableRow className="break-after-avoid">
                    <TableHead scope="colgroup" colSpan={3} className="h-auto pt-4 pb-2 font-medium whitespace-normal text-foreground [overflow-wrap:anywhere]">
                      <span lang={us.language}>{one.text}</span>
                      <span className="block text-xs font-normal text-muted-foreground">{t(`questions.baskets.${one.basket}`)}</span>
                      {movedIn(one.text, one.basket) && <span className="block font-normal"><MovedWord moved={movedIn(one.text, one.basket)!} against="zero" /></span>}
                    </TableHead>
                  </TableRow>
                  {platforms.map(({ platform }) => {
                    const cell = cellOf(answers, measured, one.id, platform);
                    const { fraction, notes } = cellText(cell, t);
                    return (
                      <TableRow key={platform}>
                        <TableHead scope="row" className="h-auto py-2 align-top font-normal whitespace-normal text-foreground">{t(`answers.platform.${platform}`)}</TableHead>
                        <TableCell className="h-auto py-2 align-top whitespace-normal">
                          {fraction ? `${t(one.basket === "brand" ? "analysis.whom.describes" : "analysis.whom.hit")}: ${fraction}` : t(cell.here.length ? "analysis.cell.noResult" : cell.missing ? "analysis.cell.noData" : "analysis.cell.noAnswer")}
                          {notes.map((note) => <span key={note} className="block text-xs text-muted-foreground">{note}</span>)}
                        </TableCell>
                        <TableCell className="h-auto py-2 align-top whitespace-normal [overflow-wrap:anywhere]">{othersIn(cell.here, t)}</TableCell>
                      </TableRow>
                    );
                  })}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    </Panel>
  );
}

function Claims({ label, rows, language, timeZone, t }: { label: string; rows: Claim[]; language: string; timeZone: string; t: T }) {
  return (
    <Table aria-label={label}>
      <TableHeader>
        <TableRow>
          <TableHead scope="col">{t("report.saying")}</TableHead>
          <TableHead scope="col">{t("report.verdict")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((one) => (
          <TableRow key={`${one.in[0].answerId} ${one.in[0].key}`}>
            <TableCell className="h-auto py-3 align-top whitespace-normal">
              <Said one={one} language={language} />
              <span className="block text-xs text-muted-foreground">{t("analysis.saidIn", { count: one.in.length, platforms: one.platforms.map((platform) => t(`answers.platform.${platform}`)).join(", ") })}</span>
            </TableCell>
            <TableCell className="h-auto py-3 align-top whitespace-normal"><span className="grid justify-items-start gap-1"><VerdictBadge {...one} /><DecidedBy decided={one.decided} timeZone={timeZone} /></span></TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** What the answers say of the firm that does not agree with the register, and how much nobody could judge. */
export async function ReportClaims({ data: { claims, report: { us, answers } }, timeZone }: { data: Analysis; timeZone: string }) {
  const t = await getTranslations();
  const judged = claims.filter(({ verdict }) => verdict);
  const wrong = judged.filter(({ verdict }) => verdict === "stale" || verdict === "invented");
  // Something left out, or said of another firm, is no wrong fact about ours.
  const others = judged.filter(({ verdict }) => verdict === "incomplete" || verdict === "collision");
  const correct = judged.length - wrong.length - others.length;
  const open = claims.length - judged.length;
  const isRead = answers.some(({ outcome }) => outcome.standing !== "unread");
  return (
    <Panel variant="plain" title={t("report.wrong")} description={t("report.wrongHelp")} data-testid="report-claims">
      <div className="grid gap-3 text-sm">
        {!isRead ? <p>{t("audit.noData")}</p> : !claims.length ? <p>{t("analysis.noClaims")}</p> : !wrong.length ? <p>{correct ? t("report.noWrong", { count: correct }) : t(judged.length ? "report.noneWrong" : "report.noneJudged")}</p> : (
          <Claims label={t("report.wrong")} rows={wrong} language={us.language} timeZone={timeZone} t={t} />
        )}
        {others.length > 0 && (
          <section className="grid gap-2">
            <h3 className="font-medium">{t("report.otherClaims")}</h3>
            <Claims label={t("report.otherClaims")} rows={others} language={us.language} timeZone={timeZone} t={t} />
          </section>
        )}
        {open > 0 && <p className="text-text-secondary">{t("report.unjudged", { count: open })}</p>}
      </div>
    </Panel>
  );
}

/** What was counted at point zero and in this measurement, side by side. */
function ThenNow({ label, about, name, rows, t }: { label: string; about: string; name: string; rows: { key: string; then: string; now: string }[]; t: T }) {
  if (!rows.length) return null;
  return (
    <section className="grid gap-2">
      <div>
        <h3 className="font-medium">{label}</h3>
        <p className="max-w-[56ch] text-xs text-muted-foreground">{about}</p>
      </div>
      <Table aria-label={label}>
        <TableHeader>
          <TableRow>
            <TableHead scope="col" className="w-full">{name}</TableHead>
            <TableHead scope="col" className="whitespace-normal">{t("report.cycle.then")}</TableHead>
            <TableHead scope="col" className="whitespace-normal">{t("report.cycle.now")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(({ key, then, now }) => (
            <TableRow key={key}>
              <TableHead scope="row" className="h-auto py-2 text-sm font-normal whitespace-normal text-foreground [overflow-wrap:anywhere]">{key}</TableHead>
              <TableCell>{then}</TableCell>
              <TableCell>{now}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}

/** The websites that answers to buying questions rest on, and whether the firm is named beside them. `compared`: with point zero, where the same answers and the mentions on the web are counted twice. */
export async function ReportSources({ data, compared }: { data: Analysis; compared?: Compared }) {
  const { domains: { all, own }, measured: { run } } = data;
  const [t, format, now] = await Promise.all([getTranslations(), getFormatter(), analysisNow(run.siteId)]);
  // The page of the sources shows the latest measurement, and none while nobody read it: only then does it hold the rest of this list.
  const both = compared?.state === "ok" ? compared : null;
  const isThere = now?.measured.run.id === run.id && isRead(data);
  return (
    <Panel variant="plain" title={t("analysis.sources")} description={t("metrics.domain_answers.what")} data-testid="report-sources">
      <div className="grid gap-3 text-sm">
        <p>{own.of ? <>{t("analysis.ownCited", own)} {own.found > 0 && t("analysis.ownFound", { count: own.found })}</> : t("audit.noData")}</p>
        {own.of > 0 && !all.length && <p>{t("analysis.noSources")}</p>}
        {all.length > 0 && (
          <Table aria-label={t("analysis.sources")}>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">{t("report.website")}</TableHead>
                <TableHead scope="col" className="whitespace-normal">{t("report.citedIn")}</TableHead>
                <TableHead scope="col" className="whitespace-normal">{t("report.namedThere")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {all.slice(0, DOMAINS).map((one) => (
                <TableRow key={one.host}>
                  <TableCell className="h-auto py-2 align-top whitespace-normal [overflow-wrap:anywhere]"><LinkChip href={`https://${one.host}/`} newTab={t("register.newTab")}>{one.host}</LinkChip><span className="block text-xs text-muted-foreground">{kindOf(one, t)}</span></TableCell>
                  <TableCell className="h-auto py-2 align-top whitespace-normal">{t("analysis.fraction", { hits: one.answers, of: own.of })}</TableCell>
                  <TableCell className="h-auto py-2 align-top whitespace-normal">{one.placed ? t("analysis.fraction", { hits: one.named, of: one.placed }) : t("audit.noData")}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {all.length > DOMAINS && <p className="text-text-secondary">{t("analysis.domainsShown", { shown: DOMAINS, total: all.length })} {isThere && <Link href={`/sites/${run.siteId}/ai/cited?list=all`} className="underline underline-offset-4 print:hidden">{t("analysis.domainsAll")}</Link>}</p>}
        {both && (
          <>
            <ThenNow label={t("report.cycle.sources")} about={t("report.namedThere")} name={t("report.website")} t={t} rows={both.domains.slice(0, DOMAINS).map(({ host, then, now }) => ({ key: host, then: then.of ? t("analysis.fraction", then) : t("audit.noData"), now: now.of ? t("analysis.fraction", now) : t("audit.noData") }))} />
            {both.domains.length > DOMAINS && <p className="text-text-secondary">{t("analysis.domainsShown", { shown: DOMAINS, total: both.domains.length })}</p>}
            <ThenNow label={t("report.cycle.mentions")} about={t("metrics.database_mentions.what")} name={t("metrics.database_mentions.name")} t={t} rows={both.mentions.map(({ name, then, now }) => ({ key: name, then: then === null ? t("audit.noData") : format.number(then), now: now === null ? t("audit.noData") : format.number(now) }))} />
          </>
        )}
      </div>
    </Panel>
  );
}

/** How each platform was asked, by which model, and how much of it came back. */
export async function ReportPlatforms({ data: { measured } }: { data: Analysis }) {
  const t = await getTranslations();
  return (
    <Table aria-label={t("report.parameters")}>
      <TableHeader>
        <TableRow>
          <TableHead scope="col">{t("report.platform")}</TableHead>
          <TableHead scope="col" className="whitespace-normal">{t("report.askedHow")}</TableHead>
          <TableHead scope="col" className="whitespace-normal">{t("report.collected")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {measured.platforms.map(({ platform, plan, valid, asked }) => (
          <TableRow key={platform}>
            <TableHead scope="row" className="h-auto py-2 align-top font-normal whitespace-normal text-foreground">{t(`answers.platform.${platform}`)}</TableHead>
            <TableCell className="h-auto py-2 align-top whitespace-normal [overflow-wrap:anywhere]">{t(`answers.origin.${ASKING[platform].origin}`)}{plan?.model && <span className="block text-xs text-muted-foreground">{plan.model}</span>}</TableCell>
            <TableCell className="h-auto py-2 align-top whitespace-normal">{plan?.state === "not_asked" ? t("answers.notAsked", { reason: reasonText(t, plan.reason) }) : t("audit.of", { count: valid, all: asked })}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
