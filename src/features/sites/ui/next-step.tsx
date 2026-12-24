import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import type { SiteFlow } from "@/platform/runs/flow-data";
import { nextStep } from "@/platform/runs/path";
import type { Words } from "./flow-text";

/** Where a site is on its way, and the one button that goes on. */
export function NextStep({ site, t }: { site: SiteFlow["site"]; t: Words["t"] }) {
  const { key, number, of } = nextStep(site);
  return (
    <div className="grid justify-items-start gap-3" data-testid="next-step">
      <p className="max-w-2xl text-sm">{t(key === "site" ? "addSite.stepConfirm" : "addSite.stepQuestions", { number, of })}</p>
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
