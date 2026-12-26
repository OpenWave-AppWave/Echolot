"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "cn";
import { hitClass } from "@/components/ui/control";
import type { Setup } from "./nav";

/** How far the setting up of a site is, and that the rest of the menu follows. In the menu the steps stand under each other, on a page in a row. */
export function SetupSteps({ setup }: { setup: Setup }) {
  const t = useTranslations("setup");
  const path = usePathname();
  if (setup === "audit") return <p className="text-xs text-text-secondary">{t("tasksLater")}</p>;
  const { id, isConfirmed, data, hasQuestions } = setup;
  const root = `/sites/${id}`;
  const steps = [
    { key: "site", href: null, state: id ? "done" : null },
    { key: "firm", href: id ? `${root}/profile` : null, state: isConfirmed ? "done" : null },
    { key: "data", href: isConfirmed ? `${root}/connect` : null, state: data },
    { key: "questions", href: isConfirmed ? `${root}/questions` : null, state: hasQuestions ? "done" : null },
  ] as const;
  return (
    <div className="grid gap-3">
      <ol aria-label={t("label")} className="grid gap-5 text-sm @3xs/main:flex @3xs/main:flex-wrap @3xs/main:gap-x-6 pointer-coarse:gap-y-6">
        {steps.map(({ key, href, state }, i) => (
          <li key={key} aria-current={!id && key === "site" ? "step" : undefined} className="flex flex-wrap items-baseline gap-x-2">
            <span aria-hidden="true" className="text-muted-foreground tabular-nums">{i + 1}</span>
            {href ? <Link href={href} aria-current={path === href ? "page" : undefined} className={cn(hitClass, "underline underline-offset-4 aria-[current=page]:font-medium")}>{t(key)}</Link> : <span>{t(key)}</span>}
            {state && <span className={cn("text-xs", state === "attention" ? "text-destructive" : "text-text-secondary")}>{t(`states.${state}`)}</span>}
          </li>
        ))}
      </ol>
      {id && <p className="text-xs text-text-secondary">{t("rest")}</p>}
    </div>
  );
}
