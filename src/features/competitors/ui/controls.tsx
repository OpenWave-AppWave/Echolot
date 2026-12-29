"use client";

import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import type { Result } from "@/platform/auth/access";
import { settle } from "@/lib/settle";

/** The two answers to a proposal. Without `accept` it is answered elsewhere. */
export function Decide({ siteId, proposalKey, isSwap, accept, refuse }: { siteId: string; proposalKey: string; isSwap: boolean; accept?: (siteId: string, key: string) => Promise<Result>; refuse: (siteId: string, key: string) => Promise<Result> }) {
  const t = useTranslations();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const answer = (action: typeof refuse, said: "competitors.swap.swapped" | "competitors.swap.addedIt" | "competitors.swap.refused") =>
    startTransition(async () => {
      const result = await settle(action)(siteId, proposalKey);
      toast(result.ok ? { title: t(said) } : { variant: "error", title: t(`errors.${result.error}`) });
      // The notice is gone, and with it the button.
      if (result.ok) document.getElementById("competitors-table")?.focus();
    });
  return (
    <>
      {accept && <Button size="sm" pending={pending} onClick={() => answer(accept, isSwap ? "competitors.swap.swapped" : "competitors.swap.addedIt")}>{t(isSwap ? "competitors.swap.swap" : "competitors.swap.add")}</Button>}
      <Button size="sm" variant="ghost" disabled={pending} onClick={() => answer(refuse, "competitors.swap.refused")}>{t("competitors.swap.notNow")}</Button>
    </>
  );
}
