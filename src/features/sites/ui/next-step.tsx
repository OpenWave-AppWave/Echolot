import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import type { SiteFlow } from "@/platform/runs/flow-data";
import { nextStep } from "@/platform/runs/path";
import type { Words } from "./flow-text";

/** Where a site is on its way, and the one button that goes on. `quiet`: on a page with an action of its own the button is a link. */
export function NextStep({ site, t, quiet = false }: { site: SiteFlow["site"]; t: Words["t"]; quiet?: boolean }) {
  const { key, number, of } = nextStep(site);
  if (quiet && key !== "site")
    return (
      <p className="max-w-2xl text-sm" data-testid="next-step">
        {t("addSite.stepQuestions", { number, of })}{" "}
        <Link href={`/sites/${site.id}`} className="underline underline-offset-4">
          {t("addSite.seeNext")}
        </Link>
      </p>
    );
  return (
    <div className="grid justify-items-start gap-3" data-testid="next-step">
      <p className="max-w-2xl text-sm">{t(key === "site" ? "addSite.stepConfirm" : "addSite.stepQuestions", { number, of })}</p>
      {key !== "site" && <p className="max-w-2xl text-sm text-text-secondary">{t("addSite.dataLater")}</p>}
      {key === "site" ? (
        <Link href={`/sites/new?site=${site.id}`} className={buttonVariants()}>
          {t("addSite.goOn")}
        </Link>
      ) : (
        <>
          <Button disabled aria-describedby="next-why">
            {t("addSite.questions")}
          </Button>
          <p id="next-why" className="text-xs text-muted-foreground">
            {t("addSite.questionsWhy")}
          </p>
        </>
      )}
    </div>
  );
}
