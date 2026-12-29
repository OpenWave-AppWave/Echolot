"use client";

import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { useToast } from "@/components/toast";
import { focusIfLost, settle } from "@/lib/settle";

type Done = { ok: true } | { ok: false; error: string };
/** Does something on the server and says how it went. */
export function useAct() {
  const t = useTranslations();
  const toast = useToast();
  const [pending, start] = useTransition();
  const act = (what: () => Promise<Done>, said?: string, then?: () => void) =>
    start(async () => {
      const result = await settle(what)();
      if (!result.ok) return toast({ variant: "error", title: t(t.has(`errors.${result.error}`) ? `errors.${result.error}` : "errors.generic") });
      if (said) toast({ title: said });
      then?.();
      focusIfLost();
    });
  return [pending, act] as const;
}
