"use client";

import { useTranslations } from "next-intl";
import { useOptimistic, useTransition } from "react";
import { useToast } from "@/components/toast";
import { Switch } from "@/components/ui/checkbox";
import { settle } from "@/lib/settle";
import { autoReadingsAction } from "../actions/readings";

/** On: the followed phrases are read by themselves, and each reading is paid. */
export function ReadingsSwitch({ siteId, on }: { siteId: string; on: boolean }) {
  const t = useTranslations();
  const toast = useToast();
  const [, startTransition] = useTransition();
  const [shown, setShown] = useOptimistic(on);
  return (
    <label className="flex min-h-8 cursor-pointer items-center gap-2 text-sm font-medium max-lg:min-h-11">
      <Switch
        checked={shown}
        onChange={(event) => {
          const next = event.target.checked;
          startTransition(async () => {
            setShown(next);
            const result = await settle(autoReadingsAction)(siteId, next);
            if (!result.ok) toast({ variant: "error", title: t(`errors.${result.error}`) });
          });
        }}
      />
      {t("positions.readings.label")}
    </label>
  );
}
