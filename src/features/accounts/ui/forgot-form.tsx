"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { Field } from "@/components/field";
import { FormMessage } from "@/components/form-message";
import { Button } from "@/components/ui/button";
import { requestResetAction } from "../actions/public";
import { settle } from "@/lib/settle";

export function ForgotForm() {
  const t = useTranslations();
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [pending, setPending] = useState(false);
  const answer = useRef<HTMLDivElement>(null);
  // The button that had the focus is gone with the form; the answer is read out from here.
  useEffect(() => answer.current?.focus(), [sent]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    const result = await settle(requestResetAction)(String(new FormData(event.currentTarget).get("email")));
    setPending(false);
    if (result.ok) setSent(true);
    else setError(t(`errors.${result.error}`));
  }

  const back = (
    <Link href="/sign-in" className="justify-self-center text-sm text-text-secondary underline-offset-2 hover:underline">
      {t("passwordReset.toSignIn")}
    </Link>
  );
  if (sent) {
    return (
      <div className="grid gap-4">
        <div ref={answer} tabIndex={-1} className="outline-none">
          <FormMessage success={t("passwordReset.sent")} />
        </div>
        {back}
      </div>
    );
  }
  return (
    <form method="post" onSubmit={onSubmit} className="grid gap-4">
      <Field id="email" name="email" type="email" autoComplete="username" required maxLength={254} label={t("common.email")} />
      {error && <FormMessage error={error} />}
      <Button pending={pending} pendingLabel={t("passwordReset.sending")} type="submit">
        {t("passwordReset.send")}
      </Button>
      {back}
    </form>
  );
}
