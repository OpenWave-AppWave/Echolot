"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useRef, useState, useTransition } from "react";
import { Textarea } from "@/components/textarea";
import { useToast } from "@/components/toast";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { settle } from "@/lib/settle";
import { markChangesAction } from "../actions/mark";

/** Has the focus when the row that was decided is gone from the list. */
export const CHANGES_ID = "changes-list";

/** Asks whether changes were planned. `about`: what changed, in full. `name`: which change, for a screen reader; without it the button says enough. */
export function MarkChanges({ siteId, ids, label, name, question, about, note: before = "", children }: { siteId: string; ids: string[]; label: string; name?: string; question: string; about: string; note?: string; children?: ReactNode }) {
  const t = useTranslations();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState(before);
  const [error, setError] = useState<string>();
  const [choice, setChoice] = useState<boolean>();
  const [pending, startTransition] = useTransition();
  const isStored = useRef(false);
  const noteId = `note-${ids[0]}-${ids.length}`;
  const change = (next: boolean) => {
    if (pending) return;
    isStored.current = false;
    setNote(before);
    setError(undefined);
    setOpen(next);
  };
  const mark = (planned: boolean) => {
    setChoice(planned);
    startTransition(async () => {
      const result = await settle(markChangesAction)(siteId, ids, planned, note);
      if (!result.ok) return setError(t(`errors.${result.error}`));
      toast({ title: t(planned ? "changes.markedPlanned" : "changes.markedNotPlanned", { count: ids.length }) });
      isStored.current = true;
      setOpen(false);
    });
  };
  return (
    <AlertDialog open={open} onOpenChange={change}>
      <AlertDialogTrigger asChild>
        <Button variant="secondary" size={name ? "xs" : "sm"} aria-label={name && `${label}: ${name}`}>{label}</Button>
      </AlertDialogTrigger>
      <AlertDialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
        onCloseAutoFocus={(event) => {
          if (!isStored.current) return;
          event.preventDefault();
          document.getElementById(CHANGES_ID)?.focus();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{question}</AlertDialogTitle>
          <AlertDialogDescription className="[overflow-wrap:anywhere]">{about}</AlertDialogDescription>
        </AlertDialogHeader>
        {children}
        <Textarea id={noteId} label={t("changes.note")} maxLength={500} rows={2} value={note} onChange={(event) => setNote(event.target.value)} error={error} />
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{t("common.cancel")}</AlertDialogCancel>
          <Button variant="secondary" pending={pending && choice === false} disabled={pending && choice === true} onClick={() => mark(false)}>{t("changes.notPlanned")}</Button>
          <Button pending={pending && choice === true} disabled={pending && choice === false} onClick={() => mark(true)}>{t("changes.planned")}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
