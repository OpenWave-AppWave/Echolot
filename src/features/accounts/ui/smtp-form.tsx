"use client";

import { useTranslations } from "next-intl";
import { type FormEvent, useState, useTransition } from "react";
import { Field } from "@/components/field";
import { FormMessage } from "@/components/form-message";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { clearSmtpAction, confirmSmtpAction, saveSmtpAction, type SmtpInput } from "../actions/instance";
import { OwnPasswordDialog } from "./own-password-dialog";

const EMPTY: SmtpInput = { host: "", port: "587", username: "", password: "", fromEmail: "", fromName: "Echolot" };

type Saved = { host: string; port: number; username: string; fromEmail: string; fromName: string } | null;

/** Shown while nobody answers for the server: the admin who did lost access or the role, or changed their password. */
export function SmtpConfirm({ host, seen }: { host: string; seen: string }) {
  const t = useTranslations();
  const toast = useToast();
  const [own, setOwn] = useState("");
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    startTransition(async () => {
      setError(undefined);
      const result = await confirmSmtpAction(own, seen);
      setOwn("");
      if (result.ok) toast({ title: t("mailServer.confirmed") });
      else setError(t(`errors.${result.error}`));
    });
  };
  return (
    <form method="post" onSubmit={submit} className="grid max-w-md gap-4 bg-muted p-4">
      <p className="text-sm [overflow-wrap:anywhere]">{t("mailServer.confirm.why", { host })}</p>
      <Field id="smtp-confirm-password" type="password" label={t("team.ownPassword")} required maxLength={1024} value={own} onChange={(e) => setOwn(e.target.value)} autoComplete="current-password" error={error} />
      <Button type="submit" pending={pending} className="justify-self-start">
        {t("mailServer.confirm.submit")}
      </Button>
    </form>
  );
}

/** The SMTP server the app sends its own mail through (password reset links, invites). */
export function SmtpForm({ saved }: { saved: Saved }) {
  const t = useTranslations();
  const toast = useToast();
  const [values, setValues] = useState<SmtpInput>(saved ? { ...saved, port: String(saved.port), password: "" } : EMPTY);
  const [own, setOwn] = useState("");
  const [removing, setRemoving] = useState(false);
  const [message, setMessage] = useState<{ error?: string; success?: string }>({});
  const [pending, startTransition] = useTransition();
  const field = (key: keyof SmtpInput) => ({ id: `smtp-${key}`, label: t(`mailServer.fields.${key}`), value: values[key], onChange: (e: { target: { value: string } }) => setValues({ ...values, [key]: e.target.value }) });

  const save = async (): Promise<typeof message> => {
    const result = await saveSmtpAction(values, own);
    setOwn("");
    if (result.ok) {
      setValues({ ...values, password: "" });
      return { success: t("mailServer.saved") };
    }
    if ("detail" in result) return { error: t("mailServer.connection", { reason: t(`connection.${result.detail}`) }) };
    if ("field" in result) return { error: t("mailServer.invalid", { field: t(`mailServer.fields.${result.field}`) }) };
    return { error: t(`errors.${result.error}`) };
  };

  return (
    <form
      method="post"
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(async () => {
          setMessage({});
          setMessage(await save().catch(() => ({ error: t("errors.generic") })));
        });
      }}
    >
      <div className="grid items-start gap-4 @lg/main:grid-cols-2">
        <Field {...field("host")} placeholder="smtp.example.com" required maxLength={253} autoComplete="off" />
        <Field {...field("port")} type="number" inputMode="numeric" min={1} max={65535} help={t("mailServer.portHelp")} required />
        <Field {...field("username")} required maxLength={254} autoComplete="off" />
        <Field {...field("password")} type="password" help={saved ? t("mailServer.passwordKeep") : undefined} required={!saved} maxLength={500} autoComplete="new-password" />
        <Field {...field("fromEmail")} type="email" help={t("mailServer.fromHelp")} required maxLength={254} />
        <Field {...field("fromName")} required maxLength={100} />
        <Field id="smtp-own-password" type="password" label={t("team.ownPassword")} help={t("mailServer.ownPasswordHelp")} required maxLength={1024} value={own} onChange={(e) => setOwn(e.target.value)} autoComplete="current-password" />
      </div>
      <FormMessage error={message.error} success={message.success} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" pending={pending}>
          {t("mailServer.save")}
        </Button>
        {saved && (
          <Button type="button" variant="ghost" disabled={pending} onClick={() => setRemoving(true)}>
            {t("mailServer.remove")}
          </Button>
        )}
      </div>
      {removing && (
        <RemoveDialog
          onClose={() => setRemoving(false)}
          onDone={() => {
            setMessage({});
            setValues(EMPTY);
            toast({ title: t("mailServer.removed") });
          }}
        />
      )}
    </form>
  );
}

function RemoveDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const t = useTranslations("mailServer");
  const run = async (password: string) => {
    const result = await clearSmtpAction(password);
    if (result.ok) onDone();
    return result;
  };
  return <OwnPasswordDialog step={{ title: t("removeTitle"), body: t("removeBody"), confirm: t("removeConfirm"), destructive: true, run }} onClose={onClose} />;
}
