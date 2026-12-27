"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { DateField } from "@/components/date-field";
import { Field } from "@/components/field";
import { FormMessage } from "@/components/form-message";
import { Textarea } from "@/components/textarea";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { focusContent, settle } from "@/lib/settle";
import { evened } from "@/lib/text";
import { FACT_TYPES, type FactType } from "@/platform/db/fact-types";
import { addFactAction, changeFactAction } from "../actions/sites";
import { Labelled } from "./profile-form";

/** `back`: the list behind the sheet. `next`: what takes the focus there, since the row of the sheet may be gone. */
type Way = { back: string; next: string };

/**
 * Leaves the sheet once its work is done. The sheet may go away before the address changes, together with a closed fact,
 * and it holds the focus until then: so the focus moves when this part of it is taken away.
 */
function useLeave({ back, next }: Way) {
  const router = useRouter();
  const to = useRef<string>(null);
  useEffect(
    () => () => {
      const id = to.current;
      if (id) setTimeout(() => (document.getElementById(id) ? document.getElementById(id)!.focus() : focusContent()));
    },
    [],
  );
  return {
    /** Before the request: its answer may already take the sheet away. */
    start: () => void (to.current = next),
    stay: () => void (to.current = null),
    leave: () => router.replace(back, { scroll: false }),
  };
}

export function FactActions({ siteId, factId, name, confirmed, back, next }: { siteId: string; factId: string; name: string; confirmed: boolean } & Way) {
  const t = useTranslations();
  const toast = useToast();
  const { start, stay, leave } = useLeave({ back, next });
  const [pending, startTransition] = useTransition();
  const change = (what: "confirm" | "close") =>
    startTransition(async () => {
      start();
      const result = await settle(changeFactAction)(siteId, factId, what);
      if (!result.ok) {
        stay();
        return toast({ variant: "error", title: t(`errors.${result.error}`) });
      }
      toast({ title: t(what === "confirm" ? "register.confirmedToast" : "register.closedToast") });
      leave();
    });
  return (
    <span className="flex flex-wrap gap-x-2 gap-y-4">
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

type Corrected = { id: string; type: FactType; subject: string; value: string; source: string };

/** Adds a fact. `corrects`: the one it takes the place of, which then goes to the history. */
export function AddFact({ siteId, today, corrects, back, next }: { siteId: string; today: string; corrects?: Corrected } & Way) {
  const t = useTranslations();
  const toast = useToast();
  // A contradiction has a form for each of its sides.
  const at = useId();
  const { start, stay, leave } = useLeave({ back, next });
  const [values, setValues] = useState({ type: corrects?.type ?? ("price" as FactType), subject: corrects?.subject ?? "", value: corrects?.value ?? "", source: corrects?.source === "document" ? "document" : "owner", reference: "", sourceDate: today });
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  const set = (key: keyof typeof values) => (value: string) => setValues((now) => ({ ...now, [key]: value }));
  const written = (text: string) => evened(text).toLowerCase();
  // Facts of one source that say the same are one fact: closing the old one would close the new one with it.
  const isSame = corrects !== undefined && values.type === corrects.type && values.source === corrects.source && written(values.subject) === written(corrects.subject) && written(values.value) === written(corrects.value);
  const field = (key: "subject" | "value" | "reference", more = {}) => <Field id={`${at}-${key}`} label={t(`register.form.${key}`)} value={values[key]} maxLength={key === "subject" ? 200 : 500} onChange={(event) => set(key)(event.target.value)} {...more} />;
  return (
    <form
      method="post"
      className="@container/fact grid gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        // A date that cannot be read stays on screen with its error, while the value is still the one before it; a typed one may be later than today.
        const date = document.getElementById(`${at}-sourceDate`);
        if (date?.ariaInvalid === "true") return date.focus();
        startTransition(async () => {
          setError(undefined);
          start();
          const result = await settle(addFactAction)(siteId, values);
          if (!result.ok) {
            stay();
            return setError(result.error);
          }
          // The new fact is stored: what fails now leaves both on the list, and a second try would add it twice.
          const closed = corrects ? await settle(changeFactAction)(siteId, corrects.id, "close") : result;
          toast(closed.ok ? { title: t(corrects ? "register.list.corrected" : "register.added") } : { variant: "error", title: t(`errors.${closed.error}`) });
          leave();
        });
      }}
    >
      <div className="grid items-start gap-x-8 gap-y-5 @xl/fact:grid-cols-2">
        <Labelled id={`${at}-type`} label={t("register.form.type")}>
          <Select id={`${at}-type`} value={values.type} options={FACT_TYPES.map((value) => ({ value, label: t(`register.types.${value}`) }))} onValueChange={set("type")} />
        </Labelled>
        {field("subject", { help: t("register.form.subjectHelp") })}
        {field("value", { required: true })}
        <Labelled id={`${at}-source`} label={t("register.form.source")}>
          <Select id={`${at}-source`} value={values.source} options={(["owner", "document"] as const).map((value) => ({ value, label: t(`register.form.${value}`) }))} onValueChange={set("source")} />
        </Labelled>
        {field("reference", { required: true, help: t("register.form.referenceHelp") })}
        <DateField id={`${at}-sourceDate`} name="sourceDate" label={t("register.form.sourceDate")} required max={today} error={values.sourceDate > today ? t("register.form.dateLater") : undefined} value={values.sourceDate} onValueChange={set("sourceDate")} />
      </div>
      <FormMessage error={error && t(`errors.${error}`)} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button type="submit" variant="secondary" pending={pending} disabled={isSame} aria-describedby={isSame ? `${at}-why` : undefined}>
          {t(corrects ? "register.list.correct" : "register.addButton")}
        </Button>
        {isSame && <p id={`${at}-why`} className="text-sm text-text-secondary">{t("register.list.unchanged")}</p>}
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
