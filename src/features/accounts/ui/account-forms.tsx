"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { Field } from "@/components/field";
import { FormMessage } from "@/components/form-message";
import { Button } from "@/components/ui/button";
import { changePasswordAction, updateNameAction } from "../actions/account";
import { settle } from "@/lib/settle";

export function ProfileForm({ name, email }: { name: string; email: string }) {
  const t = useTranslations();
  const [state, action, pending] = useActionState(settle(updateNameAction), {});
  return (
    <form action={action} className="grid max-w-md gap-4">
      <Field id="account-email" type="email" value={email} readOnly label={t("common.email")} />
      <Field id="account-name" name="name" defaultValue={name} required maxLength={100} autoComplete="name" label={t("common.name")} error={state.error && t(`errors.${state.error}`)} />
      <div className="flex items-center gap-3">
        <Button pending={pending} pendingLabel={t("common.saving")} type="submit">
          {t("common.save")}
        </Button>
        <FormMessage success={state.ok ? t("settings.account.saved") : null} />
      </div>
    </form>
  );
}

export function PasswordForm() {
  const t = useTranslations();
  const [state, action, pending] = useActionState(settle(changePasswordAction), {});
  const error = state.error && t(`errors.${state.error}`);
  // Under the field it is about, or under the form when it is about none.
  const at = { wrong_password: "current", password_mismatch: "repeat", password_too_short: "new", password_too_long: "new", password_compromised: "new" }[state.error ?? ""] ?? "form";
  return (
    <form action={action} className="grid max-w-md gap-4">
      <Field id="current-password" name="currentPassword" type="password" autoComplete="current-password" required maxLength={128} label={t("settings.account.currentPassword")} error={at === "current" ? error : undefined} />
      <Field id="new-password" name="newPassword" type="password" autoComplete="new-password" required minLength={12} maxLength={128} label={t("settings.account.newPassword")} help={t("settings.account.passwordHelp")} error={at === "new" ? error : undefined} />
      <Field id="repeat-password" name="repeatPassword" type="password" autoComplete="new-password" required maxLength={128} label={t("settings.account.repeatPassword")} error={at === "repeat" ? error : undefined} />
      {at === "form" && error && <FormMessage error={error} />}
      <div className="flex items-center gap-3">
        <Button pending={pending} pendingLabel={t("common.saving")} type="submit">
          {t("settings.account.changePassword")}
        </Button>
        <FormMessage success={state.ok ? t("settings.account.passwordChanged") : null} />
      </div>
    </form>
  );
}
