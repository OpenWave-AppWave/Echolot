"use client";

import { useFormatter, useTranslations } from "next-intl";
import { type FormEvent, useState, useTransition } from "react";
import { CopyField } from "@/components/copy-field";
import { Field } from "@/components/field";
import { FormMessage } from "@/components/form-message";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { createInviteAction, type InviteState } from "../actions/team";
import { settle } from "@/lib/settle";

export function InviteForm({ canEmail }: { canEmail: boolean }) {
  const t = useTranslations();
  const format = useFormatter();
  const [state, setState] = useState<InviteState>({});
  const [pending, startTransition] = useTransition();
  // Not a form action: React empties the form after one, and a refused invite has to keep its address and role.
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    startTransition(async () => {
      const next: InviteState = await settle(createInviteAction)(new FormData(form));
      if (!next.error) form.reset();
      setState(next);
    });
  };
  const email = state.email ?? "";
  // Under its own field, or under the form when it is about neither.
  const at = { invalid_email: "email", already_member: "email", invite_open: "email", wrong_password: "password" }[state.error ?? ""] ?? "form";
  const error = state.error && t(`errors.${state.error}`);
  return (
    <div className="grid gap-4">
      <form method="post" onSubmit={submit} className="grid gap-4">
        <div className="grid items-start gap-4 @2xl/main:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,2fr)]">
          <Field id="invite-email" name="email" type="email" autoComplete="off" required maxLength={254} label={t("common.email")} error={at === "email" ? error : undefined} />
          <div className="grid gap-2.5">
            <Label htmlFor="invite-role">{t("team.role")}</Label>
            <Select id="invite-role" name="role" defaultValue="member" aria-describedby="invite-role-help" options={[{ value: "member", label: t("team.roles.member") }, { value: "admin", label: t("team.roles.admin") }]} />
            <p id="invite-role-help" className="text-xs text-muted-foreground">
              {t("team.roleHelp")}
            </p>
          </div>
          <Field id="invite-own-password" name="ownPassword" type="password" required maxLength={1024} autoComplete="current-password" label={t("team.ownPassword")} error={at === "password" ? error : undefined} />
        </div>
        {at === "form" && <FormMessage error={error} />}
        {canEmail && <input type="hidden" name="send" value="on" />}
        <Button pending={pending} type="submit" className="justify-self-start">
          {canEmail ? t("team.invite.submitMail") : t("team.invite.submit")}
        </Button>
      </form>
      {state.link && state.expiresAt && (
        <div className="grid gap-2 bg-muted p-4" role="status">
          <p className="text-sm font-medium">{t("team.invite.created", { email })}</p>
          {state.mailed && <p className="text-sm text-text-secondary">{t("team.invite.mailed", { email })}</p>}
          {state.mailError && (
            <p className="text-sm text-warning">{t("team.invite.mailFailed", { reason: state.mailError === "rate_limited" ? t("errors.rate_limited") : t(`connection.${state.mailError}`) })}</p>
          )}
          <CopyField value={state.link} label={t("team.invite.created", { email })} />
          <p className="text-xs text-muted-foreground">{t("team.invite.shownOnce", { date: format.dateTime(new Date(state.expiresAt), { dateStyle: "medium", timeStyle: "short" }) })}</p>
        </div>
      )}
    </div>
  );
}
