"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useActionState } from "react";
import { Field } from "@/components/field";
import { FormMessage } from "@/components/form-message";
import { Button } from "@/components/ui/button";
import { replaceTemporaryPasswordAction } from "../actions/account";
import type { FormState } from "../actions/input";
import { settle } from "@/lib/settle";

export function NewPasswordForm() {
  const t = useTranslations();
  const router = useRouter();
  const [state, action, pending] = useActionState(async (before: FormState, form: FormData) => {
    const result = await settle(replaceTemporaryPasswordAction)(before, form);
    if (result.ok) router.replace("/");
    return result;
  }, {});
  return (
    <form action={action} className="grid gap-4">
      <Field id="password" name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={128} label={t("passwordReset.newPassword")} help={t("invite.passwordHelp")} />
      <Field id="repeat" name="repeat" type="password" autoComplete="new-password" required maxLength={128} label={t("passwordReset.repeat")} />
      {state.error && <FormMessage error={t(`errors.${state.error}`)} />}
      <Button pending={pending || state.ok} pendingLabel={t("common.saving")} type="submit">
        {t("newPassword.submit")}
      </Button>
    </form>
  );
}
