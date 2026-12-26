"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useTransition } from "react";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { settle } from "@/lib/settle";
import { Confirm } from "@/platform/shell/confirm";
import { runAgainAction } from "../actions/sites";
import { STATUS_ID } from "./state";

/** `estimate`: what it will cost, in words, for a run that is paid for and so asks first. */
export function RunAgain({ siteId, runId, estimate }: { siteId: string; runId: string; estimate: ReactNode }) {
  const t = useTranslations();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const start = () =>
    startTransition(async () => {
      const result = await settle(runAgainAction)(siteId, runId);
      if (result.ok) document.getElementById(STATUS_ID)?.focus();
      else toast({ variant: "error", title: t(`errors.${result.error}`) });
    });
  const button = <Button size="sm" variant="secondary" pending={pending} onClick={estimate ? undefined : start}>{t("runs.again")}</Button>;
  return estimate ? <Confirm trigger={button} question={t("runs.againQuestion")} body={<>{t("runs.againBody")}{estimate}</>} yes={t("runs.again")} onYes={start} /> : button;
}
