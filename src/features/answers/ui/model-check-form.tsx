"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { Label } from "@/components/ui/label";
import { focusContent, settle } from "@/lib/settle";
import { Confirm } from "@/platform/shell/confirm";
import { startModelCheckAction } from "../actions/model-check";

/** Which model to check, and the button that asks first: the check is paid. */
export function ModelCheckForm({ options, proposed }: { options: ComboboxOption[]; proposed: string }) {
  const t = useTranslations();
  const toast = useToast();
  const [model, setModel] = useState(options.some(({ value }) => value === proposed) ? proposed : "");
  const [pending, startTransition] = useTransition();
  const start = () =>
    startTransition(async () => {
      const result = await settle(startModelCheckAction)(model);
      if (!result.ok) return toast({ variant: "error", title: t(`errors.${result.error}`) });
      focusContent();
    });
  return (
    <div className="grid justify-items-start gap-4">
      <div className="grid w-full gap-1.5 @lg/main:max-w-1/2">
        <Label htmlFor="model-check">{t("modelCheck.model")}</Label>
        <Combobox id="model-check" options={options} value={model} onValueChange={setModel} placeholder={t("tools.openrouter.choose")} searchPlaceholder={t("tools.openrouter.search")} />
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Confirm trigger={<Button variant="secondary" disabled={!model} pending={pending} aria-describedby={model ? undefined : "model-check-why"}>{t("modelCheck.start")}</Button>} question={t("modelCheck.question", { model })} body={t("modelCheck.confirm")} yes={t("modelCheck.start")} onYes={start} />
        {!model && <p id="model-check-why" className="text-sm text-text-secondary">{t("modelCheck.why")}</p>}
      </div>
    </div>
  );
}

/** Draws the page again while a check is under way. The worker stores only its end, so there is nothing to show in between. */
export function LookAgain() {
  const router = useRouter();
  useEffect(() => {
    // A refresh without a network would leave the browser's error page.
    const timer = setInterval(() => navigator.onLine && !document.hidden && router.refresh(), 5000);
    return () => clearInterval(timer);
  }, [router]);
  return null;
}
