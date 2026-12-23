"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useState } from "react";
import { Field } from "@/components/field";
import { FormMessage } from "@/components/form-message";
import { Button } from "@/components/ui/button";
import type { Result } from "@/platform/auth/access";
import { authClient } from "@/platform/auth/auth-client";
import { acceptInviteAction, resetPasswordAction } from "../actions/public";
import { settle } from "@/lib/settle";

/** What an invite and a reset link share: use the link up with a new password, then sign in with it. */
function LinkForm({ email, submit, labels, children }: { email: string; submit: (form: FormData, password: string) => Promise<Result<{ email: string }>>; labels: { idle: string; busy: string }; children: ReactNode }) {
  const t = useTranslations();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password"));
    setPending(true);
    setError(null);
    const result = await settle(submit)(form, password);
    if (!result.ok) {
      setPending(false);
      setError(t(`errors.${result.error}`));
      return;
    }
    // When this fails, the start page asks for the sign-in.
    await authClient.signIn.email({ email: result.email, password }).catch(() => {});
    router.replace("/");
    router.refresh();
  }

  return (
    <form method="post" onSubmit={onSubmit} className="grid gap-4">
      <Field id="email" type="email" value={email} readOnly autoComplete="username" label={t("common.email")} />
      {children}
      {error && <FormMessage error={error} />}
      <Button pending={pending} pendingLabel={labels.busy} type="submit">
        {labels.idle}
      </Button>
    </form>
  );
}

export function AcceptInviteForm({ token, email }: { token: string; email: string }) {
  const t = useTranslations();
  return (
    <LinkForm email={email} submit={(form, password) => acceptInviteAction(token, String(form.get("name")), password)} labels={{ idle: t("invite.submit"), busy: t("invite.submitting") }}>
      <Field id="name" name="name" autoComplete="name" required maxLength={100} label={t("common.name")} />
      <Field id="password" name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={128} label={t("common.password")} help={t("invite.passwordHelp")} reveal />
    </LinkForm>
  );
}

export function ResetForm({ token, email }: { token: string; email: string }) {
  const t = useTranslations();
  return (
    <LinkForm email={email} submit={(form, password) => resetPasswordAction(token, password, String(form.get("repeat")))} labels={{ idle: t("passwordReset.save"), busy: t("passwordReset.saving") }}>
      <Field id="password" name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={128} label={t("passwordReset.newPassword")} help={t("invite.passwordHelp")} />
      <Field id="repeat" name="repeat" type="password" autoComplete="new-password" required minLength={12} maxLength={128} label={t("passwordReset.repeat")} />
    </LinkForm>
  );
}
