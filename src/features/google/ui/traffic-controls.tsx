"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState, useTransition } from "react";
import { Field } from "@/components/field";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { focusIfLost, settle } from "@/lib/settle";
import type { PanelSetting } from "@/platform/db/schema";
import { confirmPanelAction, saveEnquiriesAction, visitTestAction } from "../actions/traffic";

export function TestButtons({ siteId, buttons }: { siteId: string; buttons: { what: "start" | "skip" | "check"; label: string; primary?: boolean }[] }) {
  const t = useTranslations();
  const toast = useToast();
  const [pressed, setPressed] = useState<string>();
  const [pending, startTransition] = useTransition();
  // Runs when the step has ended, also when it took these buttons with it.
  useEffect(() => (pending ? focusIfLost : undefined), [pending]);
  return (
    <div className="flex flex-wrap gap-2">
      {buttons.map(({ what, label, primary }) => (
        <Button
          key={what}
          type="button"
          variant={primary ? "default" : "secondary"}
          pending={pending && pressed === what}
          disabled={pending && pressed !== what}
          onClick={() => {
            setPressed(what);
            startTransition(async () => {
              const result = await settle(visitTestAction)(siteId, what);
              if (!result.ok) toast({ title: t(`errors.${result.error}`), variant: "error" });
              else if (what === "check") toast({ title: t("traffic.test.checked") });
            });
          }}
        >
          {label}
        </Button>
      ))}
    </div>
  );
}

export function EnquiryForm({ siteId, months, typed }: { siteId: string; months: { value: string; label: string }[]; typed: Record<string, number> }) {
  const t = useTranslations();
  const toast = useToast();
  const [month, setMonth] = useState(months[0].value);
  const [number, setNumber] = useState(typed[months[0].value]?.toString() ?? "");
  const [error, setError] = useState<{ text: string }>();
  const [pending, startTransition] = useTransition();
  // Its error stands under the field and is read when the field is entered.
  useEffect(() => {
    if (error) document.getElementById("enquiry-count")?.focus();
  }, [error]);
  return (
    <form
      method="post"
      noValidate
      className="grid max-w-md gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(async () => {
          const result = await settle(saveEnquiriesAction)(siteId, month, number);
          setError(result.ok ? undefined : { text: t(`errors.${result.error}`) });
          if (result.ok) toast({ title: t("traffic.enquiries.saved") });
        });
      }}
    >
      <div className="grid gap-1.5">
        <Label htmlFor="enquiry-month">{t("traffic.enquiries.month")}</Label>
        <Select
          id="enquiry-month"
          options={months}
          value={month}
          onValueChange={(value) => {
            setMonth(value);
            setNumber(typed[value]?.toString() ?? "");
            setError(undefined);
          }}
        />
      </div>
      <Field id="enquiry-count" label={t("traffic.enquiries.number")} help={t("traffic.enquiries.help")} inputMode="numeric" autoComplete="off" maxLength={7} value={number} onChange={(event) => setNumber(event.target.value)} error={error?.text} />
      <div>
        <Button type="submit" variant="secondary" pending={pending}>
          {t("traffic.enquiries.save")}
        </Button>
      </div>
    </form>
  );
}

/** Confirms one setting of a panel, or takes the confirmation back. */
export function ConfirmPanelButton({ siteId, setting, isConfirmed }: { siteId: string; setting: PanelSetting; isConfirmed: boolean }) {
  const t = useTranslations();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const label = t(isConfirmed ? "panels.undo" : "panels.confirm");
  return (
    <Button
      type="button"
      size="sm"
      variant={isConfirmed ? "ghost" : "secondary"}
      pending={pending}
      aria-label={`${label}: ${t(`panels.settings.${setting}.name`)}`}
      onClick={() =>
        startTransition(async () => {
          const result = await settle(confirmPanelAction)(siteId, setting, !isConfirmed);
          if (!result.ok) toast({ title: t(`errors.${result.error}`), variant: "error" });
        })
      }
    >
      {label}
    </Button>
  );
}
