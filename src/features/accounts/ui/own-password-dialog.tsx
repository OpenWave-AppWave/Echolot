"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useId, useState, useTransition } from "react";
import { Field } from "@/components/field";
import { FormMessage } from "@/components/form-message";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

type Step = { title: string; body: string; confirm: string; destructive?: boolean; run: (password: string) => Promise<{ ok: true; result?: ReactNode } | { ok: false; error: string }> };

/**
 * A step that asks for one's own password. `step`: what it is about, null while closed. A step may show a `result` in
 * the dialog (a password seen once), which then stays open until it is closed.
 */
export function OwnPasswordDialog({ step, onClose }: { step: Step | null; onClose: () => void }) {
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
  if (!step) return null;
  return (
    <AlertDialog open onOpenChange={(open) => !open && !pending && close()}>
      <AlertDialogContent
        // The dialog would start at Cancel; here there is something to type first.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          document.getElementById(id)?.focus();
        }}
      >
        <form
          method="post"
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            startTransition(async () => {
              setError(null);
              const done = await step.run(own).catch(() => ({ ok: false, error: "generic" }) as const);
              setOwn("");
              if (!done.ok) setError(t(`errors.${done.error}`));
              else if (done.result) setResult(done.result);
              else close();
            });
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{step.title}</AlertDialogTitle>
            <AlertDialogDescription className={result ? "sr-only" : undefined}>{step.body}</AlertDialogDescription>
          </AlertDialogHeader>
          {result ?? <Field id={id} type="password" label={t("team.ownPassword")} required maxLength={1024} value={own} onChange={(event) => setOwn(event.target.value)} autoComplete="current-password" />}
          {error && <FormMessage error={error} />}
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
