"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useTransition } from "react";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { focusContent, settle } from "@/lib/settle";
import { Confirm } from "@/platform/shell/confirm";
import { startAuditAction } from "../actions/audit";

/** Starts audit zero after a dialog that says it is measured once. */
export function StartAudit({ siteId, estimate }: { siteId: string; /** What it will cost, in words. */ estimate: ReactNode }) {
  const t = useTranslations();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const start = () => startTransition(async () => {
    const result = await settle(startAuditAction)(siteId);
    if (!result.ok) return toast({ variant: "error", title: t(`errors.${result.error}`) });
    toast({ title: t("auditZero.started") });
    focusContent();
  });
  return <Confirm trigger={<Button pending={pending}>{t("auditZero.start")}</Button>} question={t("auditZero.question")} body={<>{t("auditZero.body")}{estimate}</>} yes={t("auditZero.start")} onYes={start} />;
}
