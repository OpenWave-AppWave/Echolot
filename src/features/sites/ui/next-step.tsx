import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import type { SiteFlow } from "@/platform/runs/flow-data";
import { nextStep } from "@/platform/runs/path";
import type { Words } from "./flow-text";
import { sitePage } from "./site-parts";

const STEP = { site: "addSite.stepConfirm", questions: "addSite.stepQuestions", audit: "addSite.stepAudit" } as const;

/** The first thing to do now, or `nothing` once a measurement was scored and left none. Another feature knows the tasks, so the page hands it in. */
export type TaskStep = { title: string; href: string; number: number; of: number } | "nothing" | null;

/** Where a site is on its way, and the one button that goes on. `quiet`: on a page with an action of its own the button is a link. */
export function NextStep({ site, t, task = null, quiet = false }: { site: SiteFlow["site"]; t: Words["t"]; task?: TaskStep; quiet?: boolean }) {
  const { key, number, of } = nextStep(site);
  if (key === "audit" && task === "nothing") return <p className="max-w-2xl text-sm" data-testid="next-step">{t("addSite.stepNothing")}</p>;
  // What was measured already gives work to do; until then the way of the site goes on.
  const isTask = key === "audit" && task !== null && task !== "nothing";
  const said = isTask ? t("addSite.stepTask", { number: task.number, of: task.of, title: task.title }) : t(STEP[key], { number, of });
  if (quiet && key !== "site")
    return (
      <p className="max-w-2xl text-sm" data-testid="next-step">
        {said}{" "}
        <Link href={isTask ? task.href : `/sites/${site.id}`} className="underline underline-offset-4">
          {t(isTask ? "addSite.openTask" : "addSite.seeNext")}
        </Link>
      </p>
    );
  return (
    <div className="grid justify-items-start gap-3" data-testid="next-step">
      <p className="max-w-2xl text-sm">{said}</p>
      {key !== "site" && !isTask && <p className="max-w-2xl text-sm text-text-secondary">{t("addSite.dataLater")}</p>}
      {isTask ? (
        <Link href={task.href} className={buttonVariants()}>{t("addSite.openTask")}</Link>
      ) : key === "audit" ? (
        <>
          <Button disabled aria-describedby="next-why">
            {t("addSite.audit")}
          </Button>
          <p id="next-why" className="text-xs text-muted-foreground">
            {t("addSite.auditWhy")}
          </p>
        </>
      ) : (
        <Link href={key === "site" ? `/sites/new?site=${site.id}` : `/sites/${site.id}/questions`} className={buttonVariants()}>
          {t(key === "site" ? "addSite.goOn" : "addSite.questions")}
        </Link>
      )}
    </div>
  );
}

/** The same on a page that another feature fills. */
export async function SiteNextStep({ id, task }: { id: string; task: TaskStep }) {
  const { site, words } = await sitePage(id);
  return <NextStep site={site} t={words.t} task={task} />;
}
