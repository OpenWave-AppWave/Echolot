"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, useTransition } from "react";
import { DateField } from "@/components/date-field";
import { Field } from "@/components/field";
import { FormMessage } from "@/components/form-message";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { settle } from "@/lib/settle";
import type { CopilotReport } from "@/platform/db/schema";
import { importCopilotAction } from "../actions/by-hand";
import type { Imported } from "../copilot";

const FILE = "copilot-file";
/** Which field an error is about. */
const fieldOf = (error: string) => (error === "copilot_own" ? "copilot-own" : error === "copilot_period" ? "copilot-from" : FILE);

/** Takes one exported file. Only when it says no days does it ask for them. */
export function CopilotForm({ siteId, site, today }: { siteId: string; site: string; today: string }) {
  const t = useTranslations();
  const toast = useToast();
  const form = useRef<HTMLFormElement>(null);
  const [asks, setAsks] = useState<CopilotReport>();
  const [days, setDays] = useState({ from: "", to: "" });
  const [error, setError] = useState<{ code: string; text: string; /** The first time a period is asked for is no mistake. */ isQuestion?: boolean }>();
  const [isOver, setIsOver] = useState(false);
  const [pending, startTransition] = useTransition();
  useEffect(() => {
    if (error) document.getElementById(fieldOf(error.code))?.focus();
  }, [error]);
  const changed = () => {
    setAsks(undefined);
    setError(undefined);
  };
  const submit = (data: FormData) =>
    startTransition(async () => {
      setError(undefined);
      const result: Imported = await settle(importCopilotAction)(siteId, data);
      if (!result.ok) {
        const wanted = "asks" in result ? result.asks : undefined;
        if (wanted) setAsks(wanted);
        const isQuestion = !!wanted && !asks;
        return setError({ code: result.error, isQuestion, text: isQuestion ? t("copilot.asks", { report: t(`copilot.report.${wanted}`) }) : t(`errors.${result.error}`, { detail: ("detail" in result && result.detail) || "" }) });
      }
      form.current?.reset();
      setAsks(undefined);
      setDays({ from: "", to: "" });
      toast({ title: result.report === "daily" ? t("copilot.doneDaily", { added: result.added, changed: result.changed }) : t("copilot.done", { report: t(`copilot.report.${result.report}`), rows: result.rows }) });
    });
  const wrong = error && fieldOf(error.code);
  return (
    <form
      ref={form}
      method="post"
      className="grid max-w-md gap-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit(new FormData(event.currentTarget));
      }}
    >
      <div
        className={`border border-dashed p-5 ${isOver ? "border-foreground bg-secondary" : "border-input"}`}
        onDragOver={(event) => {
          event.preventDefault();
          setIsOver(true);
        }}
        onDragLeave={() => setIsOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setIsOver(false);
          const input = document.getElementById(FILE) as HTMLInputElement;
          const [file] = event.dataTransfer.files;
          if (!file) return;
          const one = new DataTransfer();
          one.items.add(file);
          input.files = one.files;
          changed();
        }}
      >
        <Field id={FILE} name="file" type="file" accept=".csv,text/csv" label={t("copilot.file")} help={t("copilot.fileHelp")} error={wrong === FILE ? error?.text : undefined} onChange={changed} />
      </div>
      {asks && (
        <div className="grid gap-4 @md/main:grid-cols-2">
          {(["from", "to"] as const).map((name) => (
            <DateField key={name} id={`copilot-${name}`} name={name} label={t(`copilot.${name}`)} max={today} required value={days[name]} onValueChange={(value) => setDays((all) => ({ ...all, [name]: value }))} invalid={wrong === "copilot-from" && !error?.isQuestion} describedBy={wrong === "copilot-from" ? "copilot-error" : undefined} />
          ))}
        </div>
      )}
      <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm">
        <Checkbox id="copilot-own" name="own" className="mt-0.5" aria-invalid={wrong === "copilot-own" || undefined} aria-describedby={wrong === "copilot-own" ? "copilot-error" : undefined} />
        <span className="min-w-0 [overflow-wrap:anywhere]">{t("copilot.own", { site })}</span>
      </label>
      <div id="copilot-error" className="contents"><FormMessage error={wrong === FILE || error?.isQuestion ? undefined : error?.text} success={error?.isQuestion ? error.text : undefined} /></div>
      <div>
        <Button type="submit" variant="secondary" pending={pending} pendingLabel={t("copilot.importing")}>{t("copilot.import")}</Button>
      </div>
    </form>
  );
}
