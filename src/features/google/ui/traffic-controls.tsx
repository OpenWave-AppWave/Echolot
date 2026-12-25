"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Field } from "@/components/field";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { focusContent, settle } from "@/lib/settle";
import { saveEnquiriesAction, visitTestAction } from "../actions/traffic";

export function TestButtons({ siteId, buttons }: { siteId: string; buttons: { what: "start" | "skip" | "check"; label: string; primary?: boolean }[] }) {
  const t = useTranslations();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  return (
    <div className="flex flex-wrap gap-2">
      {buttons.map(({ what, label, primary }) => (
        <Button
          key={what}
          type="button"
          variant={primary ? "default" : "secondary"}
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              const result = await settle(visitTestAction)(siteId, what);
              if (!result.ok) toast({ title: t(`errors.${result.error}`), variant: "error" });
              else {
                if (what === "check") toast({ title: t("traffic.test.checked") });
                else focusContent();
              }
            })
          }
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
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  return (
    <form
      method="post"
      noValidate
      className="grid max-w-md gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(async () => {
          const result = await settle(saveEnquiriesAction)(siteId, month, number);
          setError(result.ok ? undefined : t(`errors.${result.error}`));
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
      <Field id="enquiry-count" label={t("traffic.enquiries.number")} help={t("traffic.enquiries.help")} inputMode="numeric" autoComplete="off" maxLength={7} value={number} onChange={(event) => setNumber(event.target.value)} error={error} />
      <div>
        <Button type="submit" variant="secondary" pending={pending}>
          {t("traffic.enquiries.save")}
        </Button>
      </div>
    </form>
  );
}
