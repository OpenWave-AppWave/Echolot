import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Panel } from "@/components/panel";
import { withoutQueryValues } from "@/platform/db/client";
import { CATALOG } from "../catalog";
import { doneOf, isInstance, offeredFor } from "../state";
import type { Facts, GuideKey } from "../types";
import { DoneBadge } from "./done-badge";
import { textOf } from "./words";

/** The tutorials that fit the website, the undone first; for admins also those of the whole app. */
export async function GuideList({ siteId, facts, admin }: { siteId: string; facts: Facts; admin: boolean }) {
  const [t, rows] = await Promise.all([
    getTranslations("guides"),
    Promise.all(offeredFor(facts, admin).map(async (guide) => ({ guide, text: await textOf(guide), done: await withoutQueryValues(doneOf(guide, isInstance(guide) ? null : siteId, facts)) }))),
  ]);
  const group = (name: "site" | "instance", of: typeof rows) =>
    of.length > 0 && (
      <Panel title={t(`list.${name}`)} data-testid={`guides-${name}`}>
        <ul className="grid divide-y divide-border">
          {of.sort((a, b) => Number(a.done.done) - Number(b.done.done)).map(({ guide, text, done }) => (
            <li key={guide} data-testid={`guide-row-${guide}`} className="grid min-w-0 justify-items-start gap-1 py-3 text-sm first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <Link id={`read-guide-${guide}`} href={hrefOf(siteId, guide)} scroll={false} className="inline-flex min-h-6 items-center font-medium underline underline-offset-4">
                  {text.title}
                </Link>
                {done.done || done.why ? <DoneBadge guide={guide} done={done} /> : <span className="text-text-secondary">{t("minutes", { count: CATALOG[guide].minutes })}</span>}
              </div>
              {!done.done && <p className="max-w-[56ch] text-text-secondary">{text.gain}</p>}
            </li>
          ))}
        </ul>
      </Panel>
    );
  return (
    <div className="grid max-w-work gap-10">
      {group("site", rows.filter(({ guide }) => !isInstance(guide)))}
      {group("instance", rows.filter(({ guide }) => isInstance(guide)))}
    </div>
  );
}

const hrefOf = (siteId: string, guide: GuideKey) => `/sites/${siteId}/guides?guide=${guide}`;
