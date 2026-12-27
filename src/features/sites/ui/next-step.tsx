import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import type { SiteFlow } from "@/platform/runs/flow-data";
import type { FlowRow } from "@/platform/runs/flow";
import { nextStep } from "@/platform/runs/path";
import type { ReactNode } from "react";
import { flowText, type Words } from "./flow-text";
import { sitePage } from "./site-parts";

const STEP = { site: "addSite.stepConfirm", data: "addSite.stepData", questions: "addSite.stepQuestions" } as const;
/** Where audit zero is. One that ended without a score has no task either, so its report is what is left to see. */
const AUDIT = { queued: "Runs", running: "Runs", waiting: "Runs", failed: "Failed", done: "NoScore", partial: "NoScore" } as const;

/** The first thing to do now, with the round it belongs to; or where a round without an open task stands, in its own words; or `nothing` once a measurement was scored and left none. Other features know them, so the page hands it in. */
export type TaskStep = { title: string; href: string; number: number; of: number; round?: number } | { said: string; label: string; href: string; isQuiet: boolean } | "nothing" | null;

/** `start`: the control that starts audit zero, on the pages that have it. `rows`: the flow of the site, as already read. */
type Shown = { site: SiteFlow["site"]; words: Words; rows?: FlowRow[]; task?: TaskStep; quiet?: boolean; start?: ReactNode };
/** Where a site is on its way, and the one button that goes on. `quiet`: on a page with an action of its own the button is a link. */
export function NextStep({ site, words, rows, task = null, quiet = false, start }: Shown) {
  const { t } = words;
  const { key, number, of } = nextStep(site);
  if (key === "audit" && task === "nothing") return <p className="max-w-[56ch] text-sm" data-testid="next-step">{t("addSite.stepNothing")}</p>;
  if (key === "audit" && task !== null && typeof task === "object" && "said" in task)
    return (
      <div className={quiet ? "text-sm" : "grid justify-items-start gap-3"} data-testid="next-step">
        <p className="max-w-[56ch] text-sm">{task.said}</p>
        <Link href={task.href} className={quiet ? "inline-flex min-h-6 items-center underline underline-offset-4" : buttonVariants(task.isQuiet ? { variant: "secondary" } : {})}>{task.label}</Link>
      </div>
    );
  const audit = key === "audit" && site.pointZero ? AUDIT[site.pointZero.status] : null;
  // A step only a person can start again, or a silent worker: then nothing may be promised.
  const stuck = audit === "Runs" ? rows?.find((row) => row.state === "attention" && "runId" in row && row.runId === site.pointZero!.id) : undefined;
  const held = stuck ?? (audit === "Runs" ? rows?.find(({ kind }) => kind === "worker") : undefined);
  // A run that waits for such a step does not end by itself; one that still runs may go on beside it.
  const isStopped = !!stuck && site.pointZero!.status === "waiting";
  const offersSearchConsole = audit === "Runs" && !isStopped && !!rows && !rows.some((row) => row.kind === "source" && row.source === "gsc" && row.state !== "off");
  // What was measured already gives work to do; until then the way of the site goes on.
  const isTask = key === "audit" && task !== null && task !== "nothing" && "title" in task;
  const said = isTask ? (task.round ? t("rounds.step", { number: task.round, task: task.number, of: task.of, title: task.title }) : t("addSite.stepTask", { number: task.number, of: task.of, title: task.title })) : number !== undefined ? t(STEP[key], { number, of }) : held ? t(isStopped ? "addSite.stepAuditStopped" : "addSite.stepAuditPart", { reason: flowText(held, words) }) : t(`addSite.stepAudit${audit ?? ""}`);
  if (quiet && key !== "site")
    return (
      <p className="max-w-[56ch] text-sm" data-testid="next-step">
        {said}{" "}
        <Link href={isTask ? task.href : `/sites/${site.id}`} className="underline underline-offset-4">
          {isTask ? t("addSite.openTask", { number: task.number }) : t("addSite.seeNext")}
        </Link>
      </p>
    );
  return (
    <div className="grid justify-items-start gap-3" data-testid="next-step">
      <p className="max-w-[56ch] text-sm">{said}</p>
      {offersSearchConsole && <Link href={`/sites/${site.id}/connect`} className="text-sm underline underline-offset-4">{t("addSite.connectMeanwhile")}</Link>}
      {isTask ? (
        <Link href={task.href} className={buttonVariants()}>{t("addSite.openTask", { number: task.number })}</Link>
      ) : audit === "Runs" ? null : audit === "NoScore" ? (
        <Link href={`/sites/${site.id}/runs/${site.pointZero!.id}`} className={buttonVariants()}>{t("addSite.seeReport")}</Link>
      ) : key === "audit" ? (
        start ?? <Link href={`/sites/${site.id}`} className={buttonVariants()}>{t("addSite.audit")}</Link>
      ) : (
        <Link href={key === "site" ? `/sites/${site.id}/profile` : `/sites/${site.id}/${key === "data" ? "connect" : "questions"}`} className={buttonVariants()}>
          {t(key === "site" ? "addSite.goOn" : key === "data" ? "addSite.data" : "addSite.questions")}
        </Link>
      )}
    </div>
  );
}

/** The same on a page that another feature fills. */
export async function SiteNextStep({ id, task, quiet, start }: { id: string; task: TaskStep; quiet?: boolean; start: ReactNode }) {
  const { site, rows, words } = await sitePage(id);
  return <NextStep site={site} rows={rows} words={words} task={task} quiet={quiet} start={start} />;
}
