"use client";

import { useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";
import { Field } from "@/components/field";
import { FormMessage } from "@/components/form-message";
import { Textarea } from "@/components/textarea";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { focusContent, settle } from "@/lib/settle";
import { FACT_TYPES, type FactType } from "@/platform/db/fact-types";
import { addFactAction, changeFactAction } from "../actions/sites";

export function FactActions({ siteId, factId, name, confirmed }: { siteId: string; factId: string; name: string; confirmed: boolean }) {
  const t = useTranslations();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const change = (what: "confirm" | "close") =>
    startTransition(async () => {
      const result = await settle(changeFactAction)(siteId, factId, what);
      if (!result.ok) return toast({ variant: "error", title: t(`errors.${result.error}`) });
      toast({ title: t(what === "confirm" ? "register.confirmedToast" : "register.closedToast") });
      focusContent();
    });
  return (
    <span className="flex flex-wrap gap-1">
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
  const field = (key: "subject" | "value" | "reference" | "sourceDate", more = {}) => <Field id={`fact-${key}`} label={t(`register.form.${key}`)} value={values[key]} maxLength={key === "subject" ? 200 : 500} onChange={(event) => set(key)(event.target.value)} {...more} />;
  return (
    <form
      method="post"
      className="@container/fact grid gap-5"
      onSubmit={(event) => {
        event.preventDefault();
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
        <div className="grid gap-1.5">
          <Label htmlFor="fact-type">{t("register.form.type")}</Label>
          <Select id="fact-type" value={values.type} options={FACT_TYPES.map((value) => ({ value, label: t(`register.types.${value}`) }))} onValueChange={set("type")} />
        </div>
        {field("subject", { help: t("register.form.subjectHelp") })}
        {field("value", { required: true })}
        <div className="grid gap-1.5">
          <Label htmlFor="fact-source">{t("register.form.source")}</Label>
          <Select id="fact-source" value={values.source} options={(["owner", "document"] as const).map((value) => ({ value, label: t(`register.form.${value}`) }))} onValueChange={set("source")} />
        </div>
        {field("reference", { required: true, help: t("register.form.referenceHelp") })}
        {field("sourceDate", { type: "date", required: true, max: today })}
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
