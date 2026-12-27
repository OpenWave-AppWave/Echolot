import Link from "next/link";
import type { ReactNode } from "react";
import { Panel } from "@/components/panel";
import { StatusLine } from "@/components/status-line";
import { buttonVariants } from "@/components/ui/button";
import type { RoundDeps, RoundView } from "@/lib/comparison";
import { withoutQueryValues } from "@/platform/db/client";
import { PanelName } from "@/platform/shell/calm";
import { Explain } from "@/platform/shell/explain";
import { type Alert, alertsOf } from "../alerts";
import { RoundLine } from "./round-line";
import { roundStep, roundWords, saidOf } from "./round-words";
import { StepNote } from "./step-note";

/** The place of the next task on the overview while a round waits for its result or has one, in the same shape: what is so, one button, where the round is when its day is not said already, and why closed. */
export async function RoundPanel({ siteId, round, alerts }: { siteId: string; round: RoundView; alerts?: ReactNode }) {
  const [{ t, short }, step] = await Promise.all([roundWords(siteId), roundStep(siteId, round)]);
  const isJudged = round.state === "judged";
  return (
    <Panel title={<PanelName>{isJudged ? step.said : t("rounds.title", { number: round.number })}</PanelName>} action={round.result && <span className="text-xs text-muted-foreground">{short(round.result.at)}</span>} data-testid="do-now">
      <div className="grid gap-5 text-sm">
        {alerts}
        <div className="grid justify-items-start gap-3" data-testid="next-step">
          <h3 className="text-base font-medium">{isJudged ? saidOf(round.tasks, t) : step.said}</h3>
          <Link href={step.href} className={buttonVariants(step.isQuiet ? { variant: "secondary" } : {})}>{step.label}</Link>
          {!step.note?.isFolded && <StepNote note={step.note} />}
        </div>
        {round.held && <RoundLine siteId={siteId} round={round} />}
        {step.note?.isFolded && <Explain label={t("rounds.wait.whyWait")}>{step.note.text}</Explain>}
      </div>
    </Panel>
  );
}

/** The same where no task stands, so that an alert is what there is to do: with the one button. `otherwise`: what stands there without an alert. */
export async function AlertStep({ siteId, deps, otherwise }: { siteId: string; deps: Pick<RoundDeps, "compare">; otherwise: ReactNode }) {
  const [{ t }, alerts] = await Promise.all([roundWords(siteId), withoutQueryValues(alertsOf(siteId, deps))]);
  if (!alerts.length) return otherwise;
  return (
    <div className="grid justify-items-start gap-3">
      <h3 className="text-base font-medium">{t("changes.alertsWaiting", { count: alerts.length })}</h3>
      {loudest(alerts).map((code) => <p key={code}>{t(`changes.alert.${code}`)}</p>)}
      <Link href={`/sites/${siteId}/changes`} className={buttonVariants()}>{t("changes.checkAlerts")}</Link>
    </div>
  );
}

/** What assistants do worse than before is named, not only counted. */
const loudest = (alerts: Alert[]) => (["presence_down", "wrong_fact"] as const).filter((code) => alerts.some((one) => one.code === code));

/** What assistants do worse than before, and how many alerts there are, each a way to them. Nothing without an alert. */
export async function AlertsAbove({ siteId, deps }: { siteId: string; deps: Pick<RoundDeps, "compare"> }) {
  const [{ t }, alerts] = await Promise.all([roundWords(siteId), withoutQueryValues(alertsOf(siteId, deps))]);
  if (!alerts.length) return null;
  const said = loudest(alerts);
  const link = (words: string) => <Link key={words} href={`/sites/${siteId}/changes`} className="inline-flex min-h-6 items-center underline underline-offset-4">{words}</Link>;
  return (
    <div className="pl-4" data-testid="alerts-above">
      <StatusLine tone={said.length || alerts.some(({ code }) => code === "outage" || code === "bots_refused") ? "error" : "stale"} items={[...said.map((code) => link(t(`changes.alert.${code}`))), link(t("changes.alertsAbove", { count: alerts.length }))]} />
    </div>
  );
}
