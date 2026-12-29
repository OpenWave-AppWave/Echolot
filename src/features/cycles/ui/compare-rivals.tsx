"use client";

import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { settle } from "@/lib/settle";
import { rhythmAction } from "../actions/rhythm";

/** The yes of an admin to the paid readings of competitors, where the measurement repeated itself before they were there. What they cost stands beside it. */
export function CompareRivals({ siteId }: { siteId: string }) {
  const t = useTranslations();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const start = () =>
    startTransition(async () => {
      const result = await settle(rhythmAction)(siteId, true);
      toast(result.ok ? { title: t("costs.repeat.rivals.saidOn") } : { variant: "error", title: t(`errors.${result.error}`) });
    });
  return <Button variant="secondary" pending={pending} onClick={start}>{t("costs.repeat.rivals.button")}</Button>;
}
