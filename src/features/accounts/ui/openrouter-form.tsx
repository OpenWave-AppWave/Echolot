"use client";

import { useTranslations } from "next-intl";
import { Suspense, use, useState } from "react";
import { Field } from "@/components/field";
import { Skeleton } from "@/components/skeleton";
import { Combobox } from "@/components/ui/combobox";
import { Label } from "@/components/ui/label";
import { saveOpenrouterAction } from "../actions/tools";
import { ToolConnection, ToolForm } from "./tool-form";

type Option = { value: string; label: string; hint?: string };
type Models = { reading: string; writing: string };
type Props = {
  /** Still on its way when the form is already there. Null: the list cannot be read now. */
  options: Promise<Option[] | null>;
  /** Saved. `writing` null: the same as for reading. */
  reading: string | null;
  writing: string | null;
  /** For reading, while nothing is saved. */
  proposed: string;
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

function KeyForm({ options, from, reading, writing, proposed, ...form }: Props & Pick<Parameters<typeof ToolForm>[0], "done" | "cancel">) {
  const t = useTranslations("tools.openrouter");
  const [key, setKey] = useState("");
  const [models, setModels] = useState<Models>({ reading: reading ?? proposed, writing: writing ?? SAME });
  // A new key is saved alone: a model is checked with the key in use, so one that cannot be saved must not hold it up.
  const withModels = from !== null && !key;
  const save = (own: string) => saveOpenrouterAction(withModels ? { key, reading: models.reading, writing: models.writing === SAME ? null : models.writing } : { key, reading: null, writing: null }, own);
  return (
    <ToolForm tool="openrouter" secret={from === null || key !== ""} save={save} {...form}>
      {from !== "server" && <Field id="openrouter-key" type="password" label={t("key")} help={t(from ? "keyKept" : "keyHelp")} required={from === null} maxLength={254} autoComplete="new-password" value={key} onChange={(event) => setKey(event.target.value)} />}
      {withModels ? (
        <Suspense
          fallback={(["reading", "writing"] as const).map((name) => (
            <div key={name} className="grid gap-1.5">
              <p className="text-sm font-medium">{t(name)}</p>
              <Skeleton className="my-1 h-8" />
              <p role="status" className="text-xs text-muted-foreground">
                {name === "reading" && t("loadingList")}
              </p>
            </div>
          ))}
        >
          <ModelFields options={options} known={[reading, writing]} models={models} onChange={setModels} />
        </Suspense>
      ) : (
        <p className="text-sm text-text-secondary @lg/main:col-span-2">{t(reading ? "keyAlone" : "keyFirst")}</p>
      )}
    </ToolForm>
  );
}

function ModelFields({ options, known, models, onChange }: { options: Props["options"]; known: (string | null)[]; models: Models; onChange: (models: Models) => void }) {
  const t = useTranslations("tools.openrouter");
  const listed = use(options);
  // What is saved stays to be chosen while the list cannot be read.
  const choices = listed ?? known.flatMap((id) => (id ? [{ value: id, label: id }] : []));
  return (["reading", "writing"] as const).map((name) => (
    <div key={name} className="grid gap-1.5">
      <Label htmlFor={`openrouter-${name}`}>{t(name)}</Label>
      {/* The room an input has around it, so that the fields of a row stand on one line. */}
      <div className="py-1 pointer-coarse:py-1.5">
        <Combobox
          id={`openrouter-${name}`}
          options={name === "writing" ? [{ value: SAME, label: t("same") }, ...choices] : choices}
          value={models[name]}
          onValueChange={(value) => onChange({ ...models, [name]: value })}
          placeholder={t("choose")}
          searchPlaceholder={t("search")}
          invalid={name === "reading" && !choices.some(({ value }) => value === models.reading)}
          aria-describedby={`openrouter-${name}-help`}
        />
      </div>
      <p id={`openrouter-${name}-help`} className="text-xs text-muted-foreground">
        {t(name === "reading" && !listed ? "listUnreadable" : `${name}Help`)}
      </p>
    </div>
  ));
}
