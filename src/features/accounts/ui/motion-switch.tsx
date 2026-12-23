"use client";

import { useTranslations } from "next-intl";
import { useId, useOptimistic, useTransition } from "react";
import { useToast } from "@/components/toast";
import { Switch } from "@/components/ui/checkbox";
import { settle } from "@/lib/settle";
import { setMotionAction } from "../actions/account";

/** On: the marks that say "works now" move. Reduced motion in the system stops them whatever this says. */
export function MotionSwitch({ reduced }: { reduced: boolean }) {
  const t = useTranslations();
  const toast = useToast();
  const help = useId();
  const [, startTransition] = useTransition();
  const [shown, setShown] = useOptimistic(reduced);
  return (
    <div className="grid justify-items-start gap-1.5">
      <label className="flex min-h-8 cursor-pointer items-center gap-2 text-sm font-medium max-lg:min-h-11">
        <Switch
          checked={!shown}
          aria-describedby={help}
          onChange={(event) => {
            const next = !event.target.checked;
            startTransition(async () => {
              setShown(next);
              const result = await settle(setMotionAction)(next);
              if (!result.ok) toast({ variant: "error", title: t(`errors.${result.error}`) });
            });
          }}
        />
        {t("settings.account.motion")}
      </label>
      <p id={help} className="text-xs text-muted-foreground">
        {t("settings.account.motionHelp")}
      </p>
    </div>
  );
}
