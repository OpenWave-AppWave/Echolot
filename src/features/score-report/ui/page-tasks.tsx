import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { withoutQueryValues } from "@/platform/db/client";
import { tasksOn } from "../read";
import { titleOf } from "./guide-text";
import { STATE } from "./task-page";

/** The part of a page's sheet about work: every task on this page that a measurement still sees. */
export async function PageTasks({ siteId, isPage }: { siteId: string; isPage: (address: string) => boolean }) {
  const [t, format, now] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(tasksOn(siteId, isPage))]);
  return (
    <section className="grid gap-2 text-sm" data-testid="page-tasks">
      <h3 className="font-medium">{t("page.tasks")}</h3>
      {now && <p className="text-xs text-muted-foreground">{t("questions.asOf", { when: format.dateTime(now.at, { dateStyle: "long", timeZone: now.timeZone }) })}</p>}
      {!now?.tasks.length ? (
        <p className="text-text-secondary">{t(now ? "page.noTasks" : "page.new")}</p>
      ) : (
        <ul className="grid gap-2">
          {now.tasks.map((one) => (
            <li key={one.id} className="flex items-start gap-2">
              <Badge variant={STATE[one.state]}>{t(`tasks.state.${one.state}`)}</Badge>
              <Link href={`/sites/${siteId}/tasks/${one.id}`} className="min-w-0 underline underline-offset-4 [overflow-wrap:anywhere]">{titleOf(one, t)}</Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
