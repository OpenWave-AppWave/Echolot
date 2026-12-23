"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useRef, useState, useTransition } from "react";
import { Field } from "@/components/field";
import { FormMessage } from "@/components/form-message";
import { Replaceable } from "@/components/replaceable";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { settle } from "@/lib/settle";
import { reasonText } from "@/platform/providers/reasons";
import { removeDataforseoAction, saveDataforseoAction } from "../actions/tools";
import { OwnPasswordDialog } from "./own-password-dialog";

/** The login and password of the provider: typed, checked, then never shown again. */
export function DataforseoLogin({ saved, attention }: { saved: boolean; attention: boolean }) {
  const t = useTranslations("tools");
  const toast = useToast();
  const [removing, setRemoving] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const run = async (password: string) => {
    const result = await removeDataforseoAction(password);
    if (result.ok) toast({ title: t("removed") });
    return result;
  };
  return (
    <>
      <Replaceable
        name={t("dataforseo.name")}
        saved={saved}
        attention={attention}
        actions={
          <Button ref={opener} type="button" variant="ghost" onClick={() => setRemoving(true)}>
            {t("remove")}
          </Button>
        }
      >
        {({ done, cancel }) => <LoginForm done={done} cancel={cancel} />}
      </Replaceable>
      {removing && <OwnPasswordDialog step={{ title: t("removeTitle"), body: t("removeBody"), confirm: t("remove"), destructive: true, run }} opener={opener} onClose={() => setRemoving(false)} />}
    </>
  );
}

function LoginForm({ done, cancel }: { done: () => void; cancel: (disabled?: boolean) => ReactNode }) {
  const t = useTranslations();
  const toast = useToast();
  const [values, setValues] = useState({ login: "", password: "" });
  const [own, setOwn] = useState("");
  const [error, setError] = useState<{ text: string; own?: boolean }>();
  const [pending, startTransition] = useTransition();
  // Its error stands under the field and is read when the field is entered.
  useEffect(() => {
    if (error?.own) document.getElementById("dataforseo-own")?.focus();
  }, [error]);
  const save = async () => {
    setError(undefined);
    const result = await settle(saveDataforseoAction)(values, own);
    setOwn("");
    if (result.ok) {
      toast({ title: t("tools.saved") });
      done();
    } else if ("detail" in result) setError({ text: t("tools.notSaved", { reason: reasonText(t, result.detail ?? null) }) });
    else setError({ text: t(`errors.${result.error}`), own: result.error === "wrong_password" });
  };
  return (
    <form
      method="post"
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(save);
      }}
    >
      <div className="grid items-start gap-4 @lg/main:grid-cols-2">
        <Field id="dataforseo-login" label={t("tools.dataforseo.login")} help={t("tools.dataforseo.loginHelp")} required maxLength={254} autoComplete="off" autoCapitalize="none" spellCheck={false} value={values.login} onChange={(event) => setValues({ ...values, login: event.target.value })} />
        <Field id="dataforseo-password" type="password" label={t("tools.dataforseo.password")} help={t("tools.dataforseo.passwordHelp")} required maxLength={254} autoComplete="new-password" value={values.password} onChange={(event) => setValues({ ...values, password: event.target.value })} />
        <Field id="dataforseo-own" type="password" label={t("team.ownPassword")} help={t("tools.ownPasswordHelp")} required maxLength={1024} autoComplete="current-password" value={own} onChange={(event) => setOwn(event.target.value)} error={error?.own ? error.text : undefined} />
      </div>
      <FormMessage error={error?.own ? undefined : error?.text} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" pending={pending}>
          {t("tools.save")}
        </Button>
        {cancel(pending)}
      </div>
    </form>
  );
}
