"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Field } from "@/components/field";
import { Textarea } from "@/components/textarea";
import { saveGoogleClientAction, saveGoogleKeyAction } from "../actions/tools";
import { ToolConnection, ToolForm } from "./tool-form";

type State = { saved: boolean; attention: boolean };
type Form = Pick<Parameters<typeof ToolForm>[0], "done" | "cancel">;

/** The key file of the service account. It is gone from the page once saved. */
export function GoogleKey({ saved, attention }: State) {
  return (
    <ToolConnection tool="google" saved={saved} removable={saved} attention={attention}>
      {(form) => <KeyForm {...form} />}
    </ToolConnection>
  );
}

function KeyForm(form: Form) {
  const t = useTranslations("tools.google");
  const [file, setFile] = useState("");
  return (
    <ToolForm tool="google" ownHelp={t("ownHelp")} save={(own) => saveGoogleKeyAction(file, own)} {...form}>
      <Textarea id="google-key" label={t("key")} help={t("keyHelp")} required rows={4} spellCheck={false} autoComplete="off" maxLength={20_000} className="font-mono" value={file} onChange={(event) => setFile(event.target.value)} />
    </ToolForm>
  );
}

export function GoogleClient({ saved, attention }: State) {
  return (
    <ToolConnection tool="google_oauth" saved={saved} removable={saved} attention={attention}>
      {(form) => <ClientForm {...form} />}
    </ToolConnection>
  );
}

function ClientForm(form: Form) {
  const [t, common] = [useTranslations("tools.google_oauth"), useTranslations("tools.google")];
  const [client, setClient] = useState({ id: "", secret: "" });
  return (
    <ToolForm tool="google_oauth" ownHelp={common("ownHelp")} optional save={(own) => saveGoogleClientAction(client, own)} {...form}>
      <Field id="google-client-id" label={t("id")} required maxLength={254} autoComplete="off" value={client.id} onChange={(event) => setClient({ ...client, id: event.target.value })} />
      <Field id="google-client-secret" type="password" label={t("secret")} help={t("secretHelp")} required maxLength={254} autoComplete="new-password" value={client.secret} onChange={(event) => setClient({ ...client, secret: event.target.value })} />
    </ToolForm>
  );
}
