"use client";

import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { Field } from "@/components/field";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { settle } from "@/lib/settle";
import { removeSiteAction } from "../actions/sites";

/** Removing a site takes everything with it, so its address is typed first. The start page follows. */
export function RemoveSite({ id, address }: { id: string; address: string }) {
  const t = useTranslations();
  const field = useId();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const change = (next: boolean) => {
    if (pending) return;
    setOpen(next);
    setTyped("");
    setError(null);
  };
  return (
    <AlertDialog open={open} onOpenChange={change}>
      <AlertDialogTrigger asChild>
        <Button variant="destructive">{t("site.remove.button")}</Button>
      </AlertDialogTrigger>
      <AlertDialogContent
        className="[overflow-wrap:anywhere]"
        // The dialog would start at Cancel; here there is something to type first.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          document.getElementById(field)?.focus();
        }}
      >
        <form
          method="post"
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            startTransition(async () => {
              setError(null);
              const result = await settle(removeSiteAction)(id, typed);
              if (result && !result.ok) setError(t(`errors.${result.error}`));
            });
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{t("site.remove.question", { address })}</AlertDialogTitle>
            <AlertDialogDescription>{t("site.remove.body")}</AlertDialogDescription>
          </AlertDialogHeader>
          <Field id={field} label={t("site.remove.type", { address })} required maxLength={2048} autoComplete="off" autoCapitalize="none" spellCheck={false} value={typed} onChange={(event) => setTyped(event.target.value)} error={error ?? undefined} />
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>{t("common.cancel")}</AlertDialogCancel>
            <Button type="submit" variant="destructive" pending={pending}>
              {t("site.remove.button")}
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
