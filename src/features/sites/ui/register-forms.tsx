"use client";

import { useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";
import { DateField } from "@/components/date-field";
import { Field } from "@/components/field";
import { FormMessage } from "@/components/form-message";
import { Textarea } from "@/components/textarea";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { focusContent, settle } from "@/lib/settle";
import { FACT_TYPES, type FactType } from "@/platform/db/fact-types";
import { addFactAction, changeFactAction } from "../actions/sites";
import { Labelled } from "./profile-form";

export function FactActions({ siteId, factId, name, confirmed }: { siteId: string; factId: string; name: string; confirmed: boolean }) {
  const t = useTranslations();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const buttons = useRef<HTMLSpanElement>(null);
  const change = (what: "confirm" | "close") => {
    // The pressed button goes away: the keyboard stays at this row, or goes to the next one, not to the top of a long list.
    // The row, not its button: a second Enter must not change another fact.
    const row = buttons.current?.closest<HTMLElement>("tr");
    const next = what === "confirm" ? row : ((row?.nextElementSibling ?? row?.previousElementSibling) as HTMLElement | null | undefined);
    startTransition(async () => {
      const result = await settle(changeFactAction)(siteId, factId, what);
      if (!result.ok) return toast({ variant: "error", title: t(`errors.${result.error}`) });
      toast({ title: t(what === "confirm" ? "register.confirmedToast" : "register.closedToast") });
      if (!next) return focusContent();
      next.tabIndex = -1;
      next.focus();
    });
  };
  return (
    <span ref={buttons} className="flex flex-wrap gap-x-2 gap-y-4 @3xl:flex-nowrap">
      {!confirmed && (
        <Button size="sm" variant="secondary" disabled={pending} aria-label={t("register.confirmFor", { name })} onClick={() => change("confirm")}>
          {t("register.confirm")}
        </Button>
      )}
      <Button size="sm" variant="ghost" disabled={pending} aria-label={t("register.closeFor", { name })} onClick={() => change("close")}>
        {t("register.close")}
      </Button>
    </span>
  );
}

export function AddFact({ siteId, today }: { siteId: string; today: string }) {
  const t = useTranslations();
  const toast = useToast();
  const empty = { type: "price" as FactType, subject: "", value: "", source: "owner", reference: "", sourceDate: today };
  const [values, setValues] = useState(empty);
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  const set = (key: keyof typeof empty) => (value: string) => setValues((now) => ({ ...now, [key]: value }));
  const field = (key: "subject" | "value" | "reference", more = {}) => <Field id={`fact-${key}`} label={t(`register.form.${key}`)} value={values[key]} maxLength={key === "subject" ? 200 : 500} onChange={(event) => set(key)(event.target.value)} {...more} />;
  return (
    <form
      method="post"
      className="@container/fact grid gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        // A date that cannot be read stays on screen with its error, while the value is still the one before it; a typed one may be later than today.
        const date = document.getElementById("fact-sourceDate");
        if (date?.ariaInvalid === "true") return date.focus();
        startTransition(async () => {
          setError(undefined);
          const result = await settle(addFactAction)(siteId, values);
          if (!result.ok) return setError(result.error);
          setValues(empty);
          toast({ title: t("register.added") });
        });
      }}
    >
      <div className="grid items-start gap-x-8 gap-y-5 @xl/fact:grid-cols-2">
        <Labelled id="fact-type" label={t("register.form.type")}>
          <Select id="fact-type" value={values.type} options={FACT_TYPES.map((value) => ({ value, label: t(`register.types.${value}`) }))} onValueChange={set("type")} />
        </Labelled>
        {field("subject", { help: t("register.form.subjectHelp") })}
        {field("value", { required: true })}
        <Labelled id="fact-source" label={t("register.form.source")}>
          <Select id="fact-source" value={values.source} options={(["owner", "document"] as const).map((value) => ({ value, label: t(`register.form.${value}`) }))} onValueChange={set("source")} />
        </Labelled>
        {field("reference", { required: true, help: t("register.form.referenceHelp") })}
        <DateField id="fact-sourceDate" name="sourceDate" label={t("register.form.sourceDate")} required max={today} error={values.sourceDate > today ? t("register.form.dateLater") : undefined} value={values.sourceDate} onValueChange={set("sourceDate")} />
      </div>
      <FormMessage error={error && t(`errors.${error}`)} />
      <div>
        <Button type="submit" variant="secondary" pending={pending}>
          {t("register.addButton")}
        </Button>
      </div>
    </form>
  );
}

/** The list a person copies and sends. The app sends nothing. */
export function OwnerQuestions({ text }: { text: string }) {
  const t = useTranslations();
  const toast = useToast();
  const area = useRef<HTMLTextAreaElement>(null);
  return (
    <div className="grid justify-items-start gap-3">
      <div className="w-full">
        <Textarea ref={area} id="owner-questions" readOnly rows={14} label={t("owner.list")} value={text} />
      </div>
      <Button
        type="button"
        variant="secondary"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            toast({ title: t("common.copied") });
          } catch {
            area.current?.select();
            toast({ variant: "error", title: t("common.copyFailed") });
          }
        }}
      >
        {t("owner.copy")}
      </Button>
    </div>
  );
}
