"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { focusIfLost, settle } from "@/lib/settle";
import type { FactType } from "@/platform/db/fact-types";
import { addFactAction, pickFactAction } from "../actions/sites";

type Version = { value: string; /** An address of the website, or of the place elsewhere that says it. */ page: string | null; factIds: string[] };
/** `confirmed`: confirmed facts say these, so a pick ends the others; else only the website says them. */
export type Picked = { type: FactType; subject: string | null; confirmed: boolean; values: Version[]; today: string };

/** Stores the pick with what the register already does: the other facts end and stay in the history, or the pick becomes the owner's fact. */
export async function storePick(siteId: string, { type, subject, confirmed, values, today }: Picked, value: string, reference: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!confirmed) return settle(addFactAction)(siteId, { type, subject: subject ?? "", value, source: "owner", reference, sourceDate: today });
  const idsOf = (isPicked: boolean) => values.filter((one) => (one.value === value) === isPicked).flatMap((one) => one.factIds);
  return settle(pickFactAction)(siteId, idsOf(true), idsOf(false));
}

/** One button for each version a task could mean. */
export function FactChoice({ siteId, taskId, choice }: { siteId: string; taskId: string; choice: Picked }) {
  const t = useTranslations();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [chosen, setChosen] = useState<string>();
  const press = (value: string) => {
    // Outside the transition: the pressed button must be known at once, or it is disabled with the others and loses the focus.
    setChosen(value);
    startTransition(async () => {
      const result = await storePick(siteId, choice, value, t("tasks.decide.reference"));
      if (!result.ok) return toast({ variant: "error", title: t(`errors.${result.error}`) });
      toast({ title: t("tasks.decide.saved") });
      // The buttons leave with the question; the state of the task stays.
      document.getElementById("task-state")?.focus();
      focusIfLost();
    });
  };
  return (
    <ul className="grid min-w-0 gap-5 text-sm [overflow-wrap:anywhere]">
      {choice.values.map(({ value, page }) => {
        const name = page === "/" ? t("audit.home") : page;
        const said = name && t("tasks.decide.on", { page: name });
        return (
          <li key={value} className="grid min-w-0 justify-items-start gap-2">
            {/* A value is words of the website and may be long: it wraps instead of pushing the page sideways. */}
            <Button variant="secondary" size="lg" className="h-auto min-h-10 max-w-full py-2 text-left whitespace-normal" pending={pending && chosen === value} disabled={pending && chosen !== value} onClick={() => press(value)}>
              {t("tasks.decide.yes", { value })}
            </Button>
            {said && (
              <p className="text-text-secondary">
                {page!.startsWith("/") ? <Link href={`/sites/${siteId}/tasks/${taskId}?${new URLSearchParams({ page: page! })}`} scroll={false} className="underline underline-offset-4">{said}</Link> : said}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
