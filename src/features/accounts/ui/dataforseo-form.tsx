"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Field } from "@/components/field";
import { saveDataforseoAction } from "../actions/tools";
import { ToolConnection, ToolForm } from "./tool-form";

/** The login and password of the provider. */
export function DataforseoLogin({ saved, attention }: { saved: boolean; attention: boolean }) {
  return (
    <ToolConnection tool="dataforseo" saved={saved} removable={saved} attention={attention}>
      {(form) => <LoginForm {...form} />}
    </ToolConnection>
  );
}

function LoginForm(form: Pick<Parameters<typeof ToolForm>[0], "done" | "cancel">) {
  const t = useTranslations("tools.dataforseo");
  const [values, setValues] = useState({ login: "", password: "" });
  return (
    <ToolForm tool="dataforseo" save={(own) => saveDataforseoAction(values, own)} {...form}>
      <Field id="dataforseo-login" label={t("login")} help={t("loginHelp")} required maxLength={254} autoComplete="off" autoCapitalize="none" spellCheck={false} value={values.login} onChange={(event) => setValues({ ...values, login: event.target.value })} />
      <Field id="dataforseo-password" type="password" label={t("password")} help={t("passwordHelp")} required maxLength={254} autoComplete="new-password" value={values.password} onChange={(event) => setValues({ ...values, password: event.target.value })} />
    </ToolForm>
  );
}
