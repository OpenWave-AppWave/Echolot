import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { z } from "zod";
import { Figure, FigureRow } from "@/components/figure";
import { Panel } from "@/components/panel";
import { StatusLine } from "@/components/status-line";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { money } from "@/lib/metrics";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import type { Amount } from "@/platform/providers/costs";
import { readingLimit } from "@/platform/runs/reading-limit";
import { AddressSheet } from "@/platform/shell/address-sheet";
import { Conclusion, ShareBar, WhereFrom } from "@/platform/shell/calm";
import { Rows } from "@/platform/shell/rows";
import { costsOf, type SiteCosts } from "../read";
import { RaiseLimit } from "./raise-limit";
import { ThresholdForm } from "./threshold-form";

const ASKED = z.object({ run: z.uuid().optional().catch(undefined), page: z.coerce.number().int().min(1).max(10_000).catch(1) });
const LIST = "costs-list";
type Search = Record<string, string | string[] | undefined>;

/**
 * What the site has cost, the bill of every run, then how it repeats itself. `estimate`: what reading the next measurement will cost, in words; the feature that reads knows it.
 * `rhythm`: whether it repeats itself, once there is something to repeat. `readings`: whether phrases are read by themselves. `nextStep`: what to go on with.
 */
export async function CostAndRhythm({ siteId, search, estimate, rhythm, readings, nextStep }: { siteId: string; search: Search; estimate: (kind: "point_zero" | "cycle") => ReactNode; rhythm?: ReactNode; readings?: ReactNode; nextStep?: ReactNode }) {
  const { user } = await requireMember();
  if (!z.uuid().safeParse(siteId).success) notFound();
  const { run: asked, page } = ASKED.parse(search);
  const [t, format, costs, limit] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(costsOf(siteId, page)), withoutQueryValues(readingLimit())]);
  if (!costs) notFound();
  const isAdmin = user.role === "admin";
  const when = (at: Date) => format.dateTime(at, { dateStyle: "medium", timeStyle: "short", timeZone: costs.zone });
  const known = ({ sum, unknown }: Amount, say: (sum: number) => string) => (sum === null ? t("costs.noData") : unknown ? t("costs.atLeast", { amount: say(sum) }) : say(sum));
  const dollars = (amount: Amount | null) => (amount ? known(amount, (sum) => money(format, sum)) : t("costs.nothingAsked"));
  // A cent is enough for a large sum; the rows say it to the last digit.
  const rounded = (sum: number) => money(format, sum >= 1 ? Math.round(sum * 100) / 100 : sum);
  const tokens = (amount: Amount) => known(amount, (sum) => format.number(sum));
  const here = `/sites/${siteId}/cost`;
  const address = (values: { page: number; run?: string }) => {
    const query = new URLSearchParams([...(values.page > 1 ? [["page", `${values.page}`]] : []), ...(values.run ? [["run", values.run]] : [])]).toString();
    return query ? `${here}?${query}` : here;
  };
  const stepName = (key: string, platform: string | null) => (t.has(`runs.steps.${key}`) ? t(`runs.steps.${key}`, { platform: platform ?? "" }) : key);
  const opened = costs.runs.find(({ id }) => id === asked);
  const { next, lastMeasured: last } = costs;
  // What else was paid for is in no row, so the sum of the rows is not all of it.
  const total = costs.total && { ...costs.total, unknown: costs.total.unknown + Number(costs.isPart) };
  const greatest = Math.max(0, ...costs.runs.map(({ cost }) => cost?.sum ?? 0));
  /** A large sum, and under it that it is too low, or why there is none. */
  const figure = (label: string, amount: Amount | null, about?: string) => {
    const short = !amount ? t("costs.nothingAsked") : amount.sum === null ? t("costs.noData") : amount.unknown ? t("costs.atLeast", { amount: "" }).trim() : null;
    return <Figure size="lg" label={label} value={amount?.sum === null || !amount ? null : rounded(amount.sum)} note={<span className="block first-letter:uppercase">{[short, about].filter(Boolean).join(", ")}</span>} />;
  };
  return (
    <div className="grid min-w-0 gap-10">
      {costs.stopped.map((one) => <Stopped key={one.runId} {...{ one, siteId, isAdmin, stepName }} spent={dollars(one.spent)} />)}

      <div className="grid gap-5">
        <Conclusion>{!costs.runs.length && page === 1 ? t("costs.noRuns") : t("costs.said", { sum: total ? known(total, rounded) : t("costs.nothingAsked") })}</Conclusion>
        {/* Two in a row on a phone: a sum with its currency is wider than a third of it. */}
        <FigureRow primary className="grid-cols-2 @md/main:grid-cols-3">
          {(costs.runs.length > 0 || page > 1) && figure(t("costs.figure.total"), total)}
          {last && figure(t("costs.figure.last"), last.cost, `${t(`runs.kinds.${last.kind}`)}, ${format.dateTime(last.at, { day: "numeric", month: "short", timeZone: costs.zone })}`)}
          <Figure size="lg" label={t("costs.figure.next")} value={t("costs.upTo", { sum: money(format, limit) })} note={t("costs.nextAbout")} />
        </FigureRow>
      </div>

      {costs.runs.length > 0 && (
        <Panel variant="plain" title={<span id={LIST} tabIndex={-1}>{t("costs.byRun")}</span>} data-testid="costs">
          <Table aria-label={t("costs.byRun")}>
            <TableHeader>
              <TableRow>
                <TableHead scope="col" className="w-1/2">{t("costs.run")}</TableHead>
                <TableHead scope="col" className="text-right">{t("tools.cost")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {costs.runs.map((one) => (
                <TableRow key={one.id}>
                  <TableHead scope="row" className="h-auto py-2 align-top text-sm font-normal whitespace-normal text-foreground">
                    <Link id={`read-run-${one.id}`} href={address({ page, run: one.id })} scroll={false} className="inline-block py-0.5 font-medium underline-offset-4 first-letter:uppercase hover:underline focus-visible:underline">{t(`runs.kinds.${one.kind}`)}<span className="sr-only">, {when(one.at)}</span></Link>
                    <span className="block text-xs text-muted-foreground"><span aria-hidden>{when(one.at)}, </span>{t(`costs.states.${one.state}`)}</span>
                  </TableHead>
                  <TableCell className="h-auto py-2.5 align-top whitespace-normal">
                    <div className="grid gap-1.5">
                      <span className="text-right">{dollars(one.cost)}</span>
                      <ShareBar value={one.cost?.sum ?? 0} of={one.cost?.sum === null || !one.cost ? 0 : greatest} />
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {costs.pages > 1 && (
            <nav aria-label={t("costs.pages")} className="flex flex-wrap items-center gap-3 pt-3 text-sm">
              {page > 1 && <Link href={address({ page: page - 1 })} className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("costs.newer")}</Link>}
              <span>{t("costs.pageOf", { page, pages: costs.pages })}</span>
              {page < costs.pages && <Link href={address({ page: page + 1 })} className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("costs.older")}</Link>}
            </nav>
          )}
        </Panel>
      )}

      <Panel variant="plain" title={t("costs.rhythm.title")} data-testid="next-measurement">
        <div className="grid items-start gap-x-8 gap-y-6 text-sm @3xl/main:grid-cols-3">
          <div className="grid max-w-[56ch] justify-items-start gap-2">
            {next.kind === "cycle" && rhythm}
            <p className="text-xs text-muted-foreground">{t(`costs.next.${next.kind}`)} {next.at ? t("costs.next.planned", { when: when(next.at) }) : t(next.kind === "cycle" ? `costs.next.repeats_${next.repeats}` : "costs.next.point_zero_when")}</p>
          </div>
          {readings}
          {/* Beside point zero alone there is nothing to fall from. */}
          {next.kind === "cycle" && (isAdmin ? <ThresholdForm siteId={siteId} points={costs.dropPoints} /> : <p>{t("costs.threshold.label")}: <span className="font-medium">{t("costs.threshold.value", { points: costs.dropPoints })}</span></p>)}
        </div>
      </Panel>

      {nextStep}

      <WhereFrom>
        <p>{t.rich("costs.runsHelp", { link: (words) => <Link href="/settings/tools" className="underline underline-offset-4">{words}</Link> })}</p>
        <p className="pt-3 font-medium text-foreground">{t("costs.atMost", { limit: money(format, limit) })}</p>
        <p>{t("costs.atMostHelp")} {isAdmin && <Link href="/settings/tools" className="underline underline-offset-4">{t("costs.changeLimit")}</Link>}</p>
        <p>{t(`costs.next.${next.kind}`)}{estimate(next.kind)}</p>
        <p>{t("costs.next.apart")}</p>
        <p className="pt-3 font-medium text-foreground">{t("positions.readings.title")}</p>
        <p>{t("positions.readings.about")}</p>
        <div data-testid="rhythm" className="pt-3">
          <Table aria-label={t("costs.rhythm.title")}>
            <TableBody>
              {([
                ["answers", next.at ? `${t("costs.rhythm.answers_on")} ${t("costs.rhythm.nextTime", { when: when(next.at) })}` : t(`costs.rhythm.answers_${next.repeats}`)],
                ["positions", costs.positions.state === "on" && costs.positions.at ? `${t("costs.rhythm.positions_on")} ${t("costs.rhythm.nextTime", { when: when(costs.positions.at) })}` : t(`costs.rhythm.positions_${costs.positions.state}`)],
                ...(costs.listing ? [["listing", costs.listing.at && costs.positions.state !== "off" ? `${t("costs.rhythm.listing_on")} ${t("costs.rhythm.nextTime", { when: when(costs.listing.at) })}` : t("costs.rhythm.listing_off")] as const] : []),
                ["changes", t(costs.isWatched ? "costs.rhythm.changes_on" : "costs.rhythm.changes_off")],
                ["uptime", t(costs.isWatched ? "costs.rhythm.uptime_on" : "costs.rhythm.uptime_off")],
                ["logs", t(costs.hasLogs ? "costs.rhythm.logsWhen" : "costs.rhythm.logsOff")],
              ] as const).map(([what, says]) => (
                <TableRow key={what}>
                  <TableHead scope="row" className="h-auto w-2/5 py-2 align-top text-sm font-normal whitespace-normal text-foreground">{t(`costs.rhythm.${what}`)}</TableHead>
                  <TableCell className="py-2 align-top whitespace-normal text-text-secondary">{says}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </WhereFrom>

      {opened && (
        <AddressSheet key={opened.id} id={`run-${opened.id}`} name={t(`runs.kinds.${opened.kind}`)} title={<span className="block first-letter:uppercase">{t(`runs.kinds.${opened.kind}`)}</span>} about={t("costs.sheetAbout", { when: when(opened.at) })} back={address({ page })} list={LIST}>
          <Rows
            label={t("costs.withTotal", { name: "OpenRouter", cost: dollars(opened.openrouter.cost) })}
            head={[t("costs.job"), t("tools.cost"), t("metrics.model_tokens_in.name"), t("metrics.model_tokens_out.name"), t("metrics.model_tokens_cached.name")]}
            empty={t("costs.nothingAsked")}
            rows={opened.openrouter.jobs.map(({ job, calls, cost, tokens: used }) => ({ key: job, cells: [<Job key="job" name={t.has(`costs.jobs.${job}`) ? t(`costs.jobs.${job}`) : job} calls={t("costs.calls", { count: calls })} />, ...[dollars(cost), tokens(used!.in), tokens(used!.out), tokens(used!.cached)].map((says, i) => <Wrapped key={i}>{says}</Wrapped>)] }))}
          />
          <Rows
            label={t("costs.withTotal", { name: "DataForSEO", cost: dollars(opened.dataforseo.cost) })}
            head={[t("costs.job"), t("tools.cost")]}
            empty={t("costs.nothingAsked")}
            rows={opened.dataforseo.jobs.map(({ job, platform, calls, cost }) => ({ key: `${job} ${platform}`, cells: [<Job key="job" name={stepName(job, platform)} calls={t("costs.calls", { count: calls })} />, dollars(cost)] }))}
          />
        </AddressSheet>
      )}
    </div>
  );
}

/** "at least 0.90" may take two lines on a phone. */
const Wrapped = ({ children }: { children: string }) => <span className="whitespace-normal">{children}</span>;
const Job = ({ name, calls }: { name: string; calls: string }) => <>{name}<span className="block text-xs text-muted-foreground">{calls}</span></>;

/** A run that spent what it may: what is done, what is left, and the way on. */
async function Stopped({ one, siteId, isAdmin, spent, stepName }: { one: SiteCosts["stopped"][number]; siteId: string; isAdmin: boolean; spent: string; stepName: (key: string, platform: string | null) => string }) {
  const [t, format] = await Promise.all([getTranslations(), getFormatter()]);
  const id = `stopped-${one.runId}`;
  const heading = one.isRaised ? t("costs.raised") : t("costs.stopped");
  // Twice as much is a first proposal and no estimate of the rest.
  const proposed = Math.min(one.limit * 2, 1000);
  return (
    <Panel title={<span id={id} tabIndex={-1}>{heading}</span>} aria-label={heading} description={t("costs.stoppedAbout", { run: t(`runs.kinds.${one.kind}`) })}>
      <div className="grid gap-5">
        <div className="pl-4">
          <StatusLine
            tone={one.isRaised ? "ok" : "error"}
            items={[
              ...one.steps.map(({ key, platform, done, total }) => (total === null ? stepName(key, platform) : t("costs.left", { what: stepName(key, platform), done, total, left: total - done }))),
              t("costs.spent", { spent, limit: money(format, one.limit) }),
            ]}
          />
        </div>
        <p className="max-w-[56ch] text-sm">{t(one.isRaised ? "costs.raisedHelp" : "costs.stoppedHelp")}</p>
        {one.isRaised ? null : isAdmin ? <RaiseLimit siteId={siteId} runId={one.runId} heading={id} proposed={format.number(proposed, { useGrouping: false, minimumFractionDigits: 2, maximumFractionDigits: 4 })} /> : <p className="text-sm">{t("costs.adminRaises")}</p>}
      </div>
    </Panel>
  );
}
