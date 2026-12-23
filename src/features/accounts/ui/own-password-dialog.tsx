"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, type RefObject, useEffect, useId, useState, useTransition } from "react";
import { Field } from "@/components/field";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { focusContent, settle } from "@/lib/settle";

type Step = { title: string; /** Whom exactly it is about, when a name may not be enough. */ about?: string; body: string; confirm: string; destructive?: boolean; run: (password: string) => Promise<{ ok: true; result?: ReactNode } | { ok: false; error: string }> };

/**
 * A step that asks for one's own password. `step`: what it is about, null while closed. A step may show a `result` in
 * the dialog (a password seen once), which then stays open until it is closed. `opener` gets the focus back.
 */
export function OwnPasswordDialog({ step, opener, onClose }: { step: Step | null; opener: RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const t = useTranslations();
  const id = useId();
  const [own, setOwn] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ReactNode>(null);
  const [pending, startTransition] = useTransition();
  const close = () => {
    setOwn("");
    setError(null);
    setResult(null);
    onClose();
  };
  // The step may take the whole row away, and the opener that just got the focus back with it.
  useEffect(
    () => () => {
      if (document.activeElement === document.body) focusContent();
    },
    [],
  );
  if (!step) return null;
  return (
    <AlertDialog open onOpenChange={(open) => !open && !pending && close()}>
      <AlertDialogContent
        // The dialog would start at Cancel; here there is something to type first.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          document.getElementById(id)?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (opener.current) opener.current.focus();
          else focusContent();
        }}
      >
        <form
          method="post"
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            startTransition(async () => {
              setError(null);
              const done = await settle(step.run)(own);
              setOwn("");
              if (!done.ok) setError(t(`errors.${done.error}`));
              else if (done.result) setResult(done.result);
              else close();
            });
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{step.title}</AlertDialogTitle>
            <AlertDialogDescription className={result ? "sr-only" : undefined}>
              {step.about && <span className="mb-1 block font-medium text-foreground [overflow-wrap:anywhere]">{step.about}</span>}
              {step.body}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {result ?? <Field id={id} type="password" label={t("team.ownPassword")} required maxLength={1024} value={own} onChange={(event) => setOwn(event.target.value)} autoComplete="current-password" error={error ?? undefined} />}
          <AlertDialogFooter>
            {result ? (
              <AlertDialogCancel>{t("common.close")}</AlertDialogCancel>
            ) : (
              <>
                <AlertDialogCancel disabled={pending}>{t("common.cancel")}</AlertDialogCancel>
                <Button type="submit" variant={step.destructive ? "destructive" : "default"} pending={pending}>
                  {step.confirm}
                </Button>
              </>
            )}
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
