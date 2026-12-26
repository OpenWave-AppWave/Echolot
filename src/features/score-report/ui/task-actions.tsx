"use client";

import { useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";
import { Textarea } from "@/components/textarea";
import { useToast } from "@/components/toast";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { settle } from "@/lib/settle";
import { checkTaskAction, decideTaskAction } from "../actions/tasks";

/** Has the focus when the button that was pressed is gone. */
export const TASK_STATE_ID = "task-state";
type Task = { siteId: string; taskId: string; /** The newest decision this page shows. */ seen: string | null };
type Choice = { what: "accepted" | "done" | "reopened" } | { what: "dismissed"; reason: string };
const SAID = { accepted: "accepted", done: "doneSaved", reopened: "reopened", dismissed: "dismissed" } as const;

function useDecide({ siteId, taskId, seen }: Task) {
  const t = useTranslations();
  const toast = useToast();
  /** The error in words, or null when it is stored. */
  return async (choice: Choice): Promise<string | null> => {
    const result = await settle(decideTaskAction)(siteId, { ...choice, taskId, seen });
    if (!result.ok) return t(`errors.${result.error}`);
    toast({ title: t(`tasks.actions.${SAID[choice.what]}`) });
    document.getElementById(TASK_STATE_ID)?.focus();
    return null;
  };
}

export function DecideButton({ what, variant = "secondary", ...task }: Task & { what: "accepted" | "done" | "reopened"; variant?: "default" | "secondary" | "ghost" }) {
  const t = useTranslations("tasks.actions");
  const toast = useToast();
  const decide = useDecide(task);
  const [pending, startTransition] = useTransition();
  const press = () => startTransition(async () => {
    const error = await decide({ what });
    if (error) toast({ variant: "error", title: error });
  });
  return <Button variant={variant} pending={pending} onClick={press}>{t(({ accepted: "accept", done: "done", reopened: "reopen" } as const)[what])}</Button>;
}

/** The app reads the website again. It may take a minute; what it saw is stored and stands on the page under the button. */
export function CheckButton({ siteId, taskId, seen, variant = "default" }: Task & { variant?: "default" | "secondary" }) {
  const t = useTranslations();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const press = () => startTransition(async () => {
    const result = await settle(checkTaskAction)(siteId, { taskId, seen });
    if (!result.ok) toast({ variant: "error", title: t(`errors.${result.error}`) });
    else if (result.checked.isDone) document.getElementById(TASK_STATE_ID)?.focus();
  });
  return <Button variant={variant} pending={pending} pendingLabel={t("tasks.checked.checking")} onClick={press}>{t("tasks.checked.button")}</Button>;
}

/** `label`: a button that already says why, which is then written in as the reason. */
export function DismissTask({ label, ...task }: Task & { label?: string }) {
  const t = useTranslations();
  const decide = useDecide(task);
  const [open, setOpen] = useState(false);
  const isStored = useRef(false);
  const [reason, setReason] = useState(label ?? "");
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  const change = (next: boolean) => {
    if (pending) return;
    setOpen(next);
    setError(undefined);
  };
  return (
    <AlertDialog open={open} onOpenChange={change}>
      <AlertDialogTrigger asChild>
        <Button variant={label ? "secondary" : "ghost"} className={label && "h-auto min-h-8 max-w-full py-1 text-left whitespace-normal"}>{label ?? t("tasks.actions.dismiss")}</Button>
      </AlertDialogTrigger>
      <AlertDialogContent
        // The dialog would start at Cancel; here there is something to write first.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          document.getElementById("dismiss-reason")?.focus();
        }}
        // The button that opened this is gone with the task it dismissed.
        onCloseAutoFocus={(event) => {
          if (!isStored.current) return;
          event.preventDefault();
          document.getElementById(TASK_STATE_ID)?.focus();
        }}
      >
        <form
          method="post"
          noValidate
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (!reason.trim()) {
              setError(t("tasks.actions.reasonMissing"));
              return document.getElementById("dismiss-reason")?.focus();
            }
            startTransition(async () => {
              const failed = await decide({ what: "dismissed", reason });
              if (failed) return setError(failed);
              isStored.current = true;
              setOpen(false);
            });
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{t("tasks.actions.dismissTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("tasks.actions.dismissBody")}</AlertDialogDescription>
          </AlertDialogHeader>
          <Textarea id="dismiss-reason" label={t("tasks.actions.reason")} help={t("tasks.actions.reasonHelp")} required maxLength={500} rows={3} value={reason} onChange={(event) => setReason(event.target.value)} error={error} />
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>{t("common.cancel")}</AlertDialogCancel>
            <Button type="submit" pending={pending}>{t("tasks.actions.dismiss")}</Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function CopyTask({ text, label, variant = "secondary" }: { text: string; label: string; variant?: "default" | "secondary" }) {
  const t = useTranslations();
  const toast = useToast();
  return (
    <Button
      variant={variant}
      onClick={() => navigator.clipboard.writeText(text).then(() => toast({ title: t("common.copied") }), () => toast({ variant: "error", title: t("common.copyFailed") }))}
    >
      {label}
    </Button>
  );
}
