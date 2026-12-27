import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { z } from "zod";
import { Panel } from "@/components/panel";
import { StatusLine } from "@/components/status-line";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableRow } from "@/components/ui/table";
import { money } from "@/lib/metrics";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import type { Amount } from "@/platform/providers/costs";
import { readingLimit } from "@/platform/runs/reading-limit";
import { AddressSheet } from "@/platform/shell/address-sheet";
import { Rows } from "@/platform/shell/rows";
import { costsOf, type SiteCosts } from "../read";
import { RaiseLimit } from "./raise-limit";
import { ThresholdForm } from "./threshold-form";

const ASKED = z.object({ run: z.uuid().optional().catch(undefined), page: z.coerce.number().int().min(1).max(10_000).catch(1) });
const LIST = "costs-list";
type Search = Record<string, string | string[] | undefined>;

/** `estimate`: what reading the next measurement will cost, in words; the feature that reads knows it. `rhythm`: whether it repeats itself, once there is something to repeat. */
export async function CostAndRhythm({ siteId, search, estimate, rhythm }: { siteId: string; search: Search; estimate: (kind: "point_zero" | "cycle") => ReactNode; rhythm?: ReactNode }) {
  const { user } = await requireMember();
  if (!z.uuid().safeParse(siteId).success) notFound();
  const { run: asked, page } = ASKED.parse(search);
  const [t, format, costs, limit] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(costsOf(siteId, page)), withoutQueryValues(readingLimit())]);
  if (!costs) notFound();
  const isAdmin = user.role === "admin";
  const when = (at: Date) => format.dateTime(at, { dateStyle: "medium", timeStyle: "short", timeZone: costs.zone });
  const known = ({ sum, unknown }: Amount, say: (sum: number) => string) => (sum === null ? t("costs.noData") : unknown ? t("costs.atLeast", { amount: say(sum) }) : say(sum));
  const dollars = (amount: Amount | null) => (amount ? known(amount, (sum) => money(format, sum)) : t("costs.nothingAsked"));
  const tokens = (amount: Amount) => known(amount, (sum) => format.number(sum));
  const here = `/sites/${siteId}/cost`;
  const address = (values: { page: number; run?: string }) => {
    const query = new URLSearchParams([...(values.page > 1 ? [["page", `${values.page}`]] : []), ...(values.run ? [["run", values.run]] : [])]).toString();
    return query ? `${here}?${query}` : here;
  };
  const stepName = (key: string, platform: string | null) => (t.has(`runs.steps.${key}`) ? t(`runs.steps.${key}`, { platform: platform ?? "" }) : key);
  const opened = costs.runs.find(({ id }) => id === asked);
  const { next } = costs;
  return (
    <div className="grid min-w-0 gap-10">
      {costs.stopped.map((one) => <Stopped key={one.runId} {...{ one, siteId, isAdmin, stepName }} spent={dollars(one.spent)} />)}

      <Panel variant="plain" title={t("costs.atMost", { limit: money(format, limit) })} description={t("costs.atMostHelp")}>
        <div className="grid max-w-[56ch] justify-items-start gap-3 text-sm" data-testid="next-measurement">
          {next.kind === "cycle" && rhythm}
          {/* Beside point zero alone there is nothing to fall from. */}
          {next.kind === "cycle" && (isAdmin ? <ThresholdForm siteId={siteId} points={costs.dropPoints} /> : <p>{t("costs.threshold.label")}: <span className="font-medium">{t("costs.threshold.value", { points: costs.dropPoints })}</span></p>)}
          <p>
            <span className="font-medium">{t(`costs.next.${next.kind}`)}</span> {next.at ? t("costs.next.planned", { when: when(next.at) }) : t(next.kind === "cycle" ? `costs.next.repeats_${next.repeats}` : "costs.next.point_zero_when")}
            {estimate(next.kind)}
          </p>
          <p className="text-text-secondary">{t("costs.next.apart")}</p>
          {isAdmin && <Link href="/settings/tools" className="underline underline-offset-4">{t("costs.changeLimit")}</Link>}
        </div>
      </Panel>

      <Panel variant="plain" title={<span id={LIST} tabIndex={-1}>{t("costs.runs")}</span>} description={t.rich("costs.runsHelp", { link: (words) => <Link href="/settings/tools" className="underline underline-offset-4">{words}</Link> })} data-testid="costs">
        <Rows
          label={t("costs.runs")}
          isTitled={false}
          head={[t("costs.run"), "DataForSEO", "OpenRouter"]}
          empty={t("costs.noRuns")}
          rows={costs.runs.map((one) => ({
            key: one.id,
            cells: [
              <div key="run" className="grid justify-items-start">
                <Link id={`read-run-${one.id}`} href={address({ page, run: one.id })} scroll={false} className="inline-block py-0.5 underline underline-offset-4 first-letter:uppercase">{t(`runs.kinds.${one.kind}`)}<span className="sr-only">, {when(one.at)}</span></Link>
                <span className="text-xs text-muted-foreground"><span aria-hidden>{when(one.at)}, </span>{t(`costs.states.${one.state}`)}</span>
              </div>,
              <Wrapped key="dataforseo">{dollars(one.dataforseo.cost)}</Wrapped>,
              <Wrapped key="openrouter">{dollars(one.openrouter.cost)}</Wrapped>,
            ],
          }))}
        />
        {costs.pages > 1 && (
          <nav aria-label={t("costs.pages")} className="flex flex-wrap items-center gap-3 pt-3 text-sm">
            {page > 1 && <Link href={address({ page: page - 1 })} className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("costs.newer")}</Link>}
            <span>{t("costs.pageOf", { page, pages: costs.pages })}</span>
            {page < costs.pages && <Link href={address({ page: page + 1 })} className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("costs.older")}</Link>}
          </nav>
        )}
      </Panel>

      <Panel variant="plain" title={t("costs.rhythm.title")} data-testid="rhythm">
        <Table aria-label={t("costs.rhythm.title")}>
          <TableBody>
            {([
              ["answers", next.at ? `${t("costs.rhythm.answers_on")} ${t("costs.rhythm.nextTime", { when: when(next.at) })}` : t(`costs.rhythm.answers_${next.repeats}`)],
              ["positions", costs.positions.state === "on" && costs.positions.at ? `${t("costs.rhythm.positions_on")} ${t("costs.rhythm.nextTime", { when: when(costs.positions.at) })}` : t(`costs.rhythm.positions_${costs.positions.state}`)],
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
      </Panel>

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
