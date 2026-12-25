"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, useTransition } from "react";
import { FormMessage } from "@/components/form-message";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { focusIfLost, settle } from "@/lib/settle";
import { reasonText } from "@/platform/providers/reasons";
import { makeKeyAction, submitAllAction, switchBingAction, switchOffAction, switchOnAction } from "../actions/submissions";

type Answer = { ok: true } | { ok: false; error: string; detail?: string };
const DOES = {
  bingOn: (siteId: string): Promise<Answer> => switchBingAction(siteId, true),
  bingOff: (siteId: string): Promise<Answer> => switchBingAction(siteId, false),
  key: (siteId: string): Promise<Answer> => makeKeyAction(siteId),
  // It was said when IndexNow was switched on.
  again: (siteId: string): Promise<Answer> => switchOnAction(siteId, true),
  all: (siteId: string): Promise<Answer> => submitAllAction(siteId),
  off: (siteId: string): Promise<Answer> => switchOffAction(siteId),
};

function useStep() {
  const t = useTranslations();
  const [pending, startTransition] = useTransition();
  // Runs when the step has ended, also when it took this button with it.
  useEffect(() => (pending ? focusIfLost : undefined), [pending]);
  const said = (result: Exclude<Answer, { ok: true }>) => (result.detail ? t("submissions.indexnow.notFound", { reason: reasonText(t, result.detail) }) : t(`errors.${result.error}`));
  return { t, pending, startTransition, said };
}

/** One press, one change. */
export function SubmitButton({ siteId, what }: { siteId: string; what: keyof typeof DOES }) {
  const { t, pending, startTransition, said } = useStep();
  const toast = useToast();
  const press = () =>
    startTransition(async () => {
      const result: Answer = await settle(DOES[what])(siteId);
      toast(result.ok ? { title: t(`submissions.done.${what}`) } : { title: said(result), variant: "error" });
    });
  return <Button type="button" variant={what.toLowerCase().endsWith("off") ? "ghost" : "secondary"} pending={pending} onClick={press}>{t(`submissions.do.${what}`)}</Button>;
}

/** Looks for the file, after the member has said that nobody else sends the same addresses. */
export function IndexNowOn({ siteId }: { siteId: string }) {
  const { t, pending, startTransition, said } = useStep();
  const toast = useToast();
  const [alone, setAlone] = useState(false);
  const [error, setError] = useState<string>();
  const [isUnticked, setIsUnticked] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const submit = () =>
    startTransition(async () => {
      setError(undefined);
      setIsUnticked(false);
      const result: Answer = await settle(switchOnAction)(siteId, alone);
      if (!result.ok) {
        const lacksTick = result.error === "indexnow_alone";
        setIsUnticked(lacksTick);
        if (lacksTick) box.current?.focus();
        return setError(said(result));
      }
      toast({ title: t("submissions.done.on") });
    });
  return (
    <form
      method="post"
      className="grid gap-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm">
        <Checkbox ref={box} className="mt-0.5" aria-invalid={isUnticked || undefined} aria-describedby={isUnticked ? "indexnow-alone-error" : undefined} checked={alone} onChange={(event) => setAlone(event.target.checked)} />
        <span className="min-w-0">{t("submissions.indexnow.alone")}</span>
      </label>
      <div id="indexnow-alone-error" className="empty:hidden"><FormMessage error={error} /></div>
      <div>
        <Button type="submit" variant="secondary" pending={pending} pendingLabel={t("bing.checking")}>{t("submissions.do.on")}</Button>
      </div>
    </form>
  );
}
