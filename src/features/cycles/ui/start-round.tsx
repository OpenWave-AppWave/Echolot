"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { settle } from "@/lib/settle";
import { startRound } from "../actions/next-round";

/** Has the focus once the next round has started: the button is gone then. */
export const ROUND_ID = "round";

export function StartRound({ siteId, after }: { siteId: string; after: number }) {
  const t = useTranslations();
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const start = () =>
    startTransition(async () => {
      const result = await settle(startRound)(siteId, after);
      if (!result.ok) return toast({ variant: "error", title: t(`errors.${result.error}`) });
      toast({ title: t("rounds.result.started", { number: after + 1 }) });
      router.push(`/sites/${siteId}/round`);
      document.getElementById(ROUND_ID)?.focus();
    });
  return <Button pending={pending} onClick={start}>{t(pending ? "rounds.result.starting" : "rounds.result.start", { number: after + 1 })}</Button>;
}
