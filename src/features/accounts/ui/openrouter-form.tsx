"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Field } from "@/components/field";
import { Combobox } from "@/components/ui/combobox";
import { Label } from "@/components/ui/label";
import { saveOpenrouterAction } from "../actions/tools";
import { ToolConnection, ToolForm } from "./tool-form";

type Option = { value: string; label: string; hint?: string };
type Props = {
  /** Null: the list cannot be read now. */
  options: Option[] | null;
  /** Saved or proposed. `writing` null: the same as for reading. */
  reading: string | null;
  writing: string | null;
  /** Where the key in use comes from; null when there is none. */
  from: "server" | "settings" | null;
};

/** The key and the models that read and write. */
export function OpenrouterConnection({ saved, removable, attention, ...props }: Props & { saved: boolean; removable: boolean; attention: boolean }) {
  return (
    <ToolConnection tool="openrouter" saved={saved} removable={removable} attention={attention}>
      {(form) => <KeyForm {...props} {...form} />}
    </ToolConnection>
  );
}

const SAME = "same";

function KeyForm({ options, from, reading, writing, ...form }: Props & Pick<Parameters<typeof ToolForm>[0], "done" | "cancel">) {
  const t = useTranslations("tools.openrouter");
  const [key, setKey] = useState("");
  const [models, setModels] = useState({ reading: reading ?? "", writing: writing ?? SAME });
  const save = (own: string) => saveOpenrouterAction({ key, reading: models.reading, writing: models.writing === SAME ? null : models.writing }, own);
  // What is saved stays to be chosen while the list cannot be read.
  const known = options ?? [reading, writing].flatMap((id) => (id ? [{ value: id, label: id }] : []));
  const choice = (name: "reading" | "writing", first: Option[] = []) => (
    <div className="grid gap-1.5">
      <Label htmlFor={`openrouter-${name}`}>{t(name)}</Label>
      <Combobox id={`openrouter-${name}`} options={[...first, ...known]} value={models[name]} onValueChange={(value) => setModels({ ...models, [name]: value })} placeholder={t("choose")} searchPlaceholder={t("search")} aria-describedby={`openrouter-${name}-help`} />
      <p id={`openrouter-${name}-help`} className="text-xs text-muted-foreground">
        {t(options ? `${name}Help` : "listUnreadable")}
      </p>
    </div>
  );
  return (
    <ToolForm tool="openrouter" secret={from === null || key !== ""} save={save} {...form}>
      {from !== "server" && <Field id="openrouter-key" type="password" label={t("key")} help={t(from ? "keyKept" : "keyHelp")} required={from === null} maxLength={254} autoComplete="new-password" value={key} onChange={(event) => setKey(event.target.value)} />}
      {choice("reading")}
      {choice("writing", [{ value: SAME, label: t("same") }])}
    </ToolForm>
  );
}
