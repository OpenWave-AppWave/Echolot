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
import { removeToolAction, type Tool } from "../actions/tools";
import { OwnPasswordDialog } from "./own-password-dialog";

type Form = { done: () => void; cancel: (disabled?: boolean) => ReactNode };

/** What is saved about a tool: change it, or disconnect the tool. `removable`: there is a stored secret to remove. */
export function ToolConnection({ tool, saved, removable, attention, children }: { tool: Tool; saved: boolean; removable: boolean; attention: boolean; children: (form: Form) => ReactNode }) {
  const t = useTranslations("tools");
  const toast = useToast();
  const [removing, setRemoving] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const name = t(`${tool}.name`);
  const run = async (password: string) => {
    const result = await removeToolAction(tool, password);
    if (result.ok) toast({ title: t("removed", { name }) });
    return result;
  };
  return (
    <>
      <Replaceable
        name={name}
        saved={saved}
        attention={attention}
        actions={
          removable && (
            <Button ref={opener} type="button" variant="ghost" aria-label={t("removeFor", { name })} onClick={() => setRemoving(true)}>
              {t("remove")}
            </Button>
          )
        }
      >
        {children}
      </Replaceable>
      {removing && <OwnPasswordDialog step={{ title: t("removeTitle", { name }), body: t(`${tool}.removeBody`), confirm: t("remove"), destructive: true, run }} opener={opener} onClose={() => setRemoving(false)} />}
    </>
  );
}

type Refusal = { ok: false; error: "tool_refused"; detail: string; model?: string } | { ok: false; error: Exclude<string, "tool_refused">; detail?: undefined; model?: undefined };

/** The form of a tool: what is typed is checked at the provider, then saved, then never shown again. */
export function ToolForm({ tool, secret = true, ownHelp, optional = false, save, done, cancel, children }: Form & {
  tool: Tool;
  /** A key or a password is being saved, so the person proves who they are. */
  secret?: boolean;
  /** Why the own password is asked for; a paid account when left out. */
  ownHelp?: string;
  /** Another form of the page is the next step. */
  optional?: boolean;
  save: (ownPassword: string) => Promise<{ ok: true } | Refusal>;
  children: ReactNode;
}) {
  const t = useTranslations();
  const toast = useToast();
  const [own, setOwn] = useState("");
  const [error, setError] = useState<{ text: string; own?: boolean }>();
  const [pending, startTransition] = useTransition();
  // Its error stands under the field and is read when the field is entered.
  useEffect(() => {
    if (error?.own) document.getElementById(`${tool}-own`)?.focus();
  }, [error, tool]);
  const submit = async () => {
    setError(undefined);
    const result = await settle(save)(own);
    setOwn("");
    if (result.ok) {
      toast({ title: t("tools.saved") });
      done();
    } else if ("detail" in result && result.detail) {
      const reason = reasonText(t, result.detail);
      setError({ text: result.model ? t("tools.notSavedModel", { model: result.model, reason }) : t("tools.notSaved", { reason }) });
    } else setError({ text: t(`errors.${result.error}`), own: result.error === "wrong_password" });
  };
  return (
    <form
      method="post"
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(submit);
      }}
    >
      <div className="grid items-start gap-4 @lg/main:grid-cols-2">
        {children}
        {secret && <Field id={`${tool}-own`} type="password" label={t("team.ownPassword")} help={ownHelp ?? t("tools.ownPasswordHelp")} required maxLength={1024} autoComplete="current-password" value={own} onChange={(event) => setOwn(event.target.value)} error={error?.own ? error.text : undefined} />}
      </div>
      <FormMessage error={error?.own ? undefined : error?.text} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant={optional ? "secondary" : "default"} pending={pending} pendingLabel={t("tools.saving")}>
          {t("tools.save")}
        </Button>
        {cancel(pending)}
      </div>
    </form>
  );
}
