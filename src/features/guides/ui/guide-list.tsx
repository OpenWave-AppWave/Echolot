import { cn } from "cn";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { Fragment } from "react";
import { withoutQueryValues } from "@/platform/db/client";
import { Conclusion, ShareBar } from "@/platform/shell/calm";
import { CATALOG } from "../catalog";
import { doneOf, isInstance, offeredFor } from "../state";
import type { Facts, GuideKey } from "../types";
import { DoneBadge } from "./done-badge";
import { textOf } from "./words";

/** How many of the tutorials that fit the website are done, then each with what it gives and how long it takes, the undone first; for admins also those of the whole app. */
export async function GuideList({ siteId, facts, admin }: { siteId: string; facts: Facts; admin: boolean }) {
  const [t, format, rows] = await Promise.all([
    getTranslations("guides"),
    getFormatter(),
    Promise.all(offeredFor(facts, admin).map(async (guide) => ({ guide, text: await textOf(guide), done: await withoutQueryValues(doneOf(guide, isInstance(guide) ? null : siteId, facts)) }))),
  ]);
  const hits = rows.filter(({ done }) => done.done).length;
  const groups = (["site", "instance"] as const).map((name) => ({ name, of: rows.filter(({ guide }) => isInstance(guide) === (name === "instance")).sort((a, b) => Number(a.done.done) - Number(b.done.done)) })).filter(({ of }) => of.length);
  return (
    <div className="grid w-full max-w-work min-w-0 gap-10">
      <div className="grid gap-5">
        <Conclusion>{t("said", { hits, of: rows.length })}</Conclusion>
        <ShareBar value={hits} of={rows.length} />
      </div>
      {/* The columns are those of the whole list, so both groups stand in one table. */}
      <div className="grid min-w-0 text-sm @3xl/main:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] @3xl/main:gap-x-6">
        <div aria-hidden className={cn(LINE, "hidden border-foreground pb-2 text-xs text-muted-foreground @3xl/main:grid")}>
          <span>{t("guide")}</span>
          <span>{t("gives")}</span>
          <span className="text-right">{t("time")}</span>
        </div>
        {groups.map(({ name, of }) => (
          <Fragment key={name}>
            {groups.length > 1 && <h2 id={`guides-${name}`} className="col-span-full pt-6 pb-1 text-xs font-medium text-text-secondary">{t(`list.${name}`)}</h2>}
            <ul aria-labelledby={groups.length > 1 ? `guides-${name}` : undefined} className="col-span-full grid @3xl/main:grid-cols-subgrid" data-testid={`guides-${name}`}>
              {of.map(({ guide, text, done }) => (
                <li key={guide} data-testid={`guide-row-${guide}`} className={cn(LINE, "relative py-2.5 hover:bg-accent @3xl/main:items-baseline")}>
                  <Link id={`read-guide-${guide}`} href={hrefOf(siteId, guide)} scroll={false} className="min-w-0 font-medium outline-offset-2 after:absolute after:inset-0">{text.title}</Link>
                  <span className="min-w-0 text-text-secondary">{text.gain}</span>
                  <span className="text-muted-foreground tabular-nums @3xl/main:justify-self-end">{done.done || done.why ? <DoneBadge guide={guide} done={done} /> : format.number(CATALOG[guide].minutes, { style: "unit", unit: "minute" })}</span>
                </li>
              ))}
            </ul>
          </Fragment>
        ))}
      </div>
    </div>
  );
}

/** One line of the list, in its columns where there is room for them. */
const LINE = "col-span-full grid gap-y-1 border-b border-border @3xl/main:grid-cols-subgrid";
const hrefOf = (siteId: string, guide: GuideKey) => `/sites/${siteId}/guides?guide=${guide}`;
