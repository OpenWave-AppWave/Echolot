"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Field } from "@/components/field";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { settle } from "@/lib/settle";
import { thresholdAction } from "../actions/threshold";

const ID = "alert-threshold";

export function ThresholdForm({ siteId, points }: { siteId: string; points: number }) {
  const t = useTranslations();
  const toast = useToast();
  const [value, setValue] = useState(`${points}`);
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  return (
    <form
      method="post"
      className="grid w-full max-w-[22rem] justify-items-start gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(async () => {
          setError(undefined);
          // What is no number is refused by the server.
          const result = await settle(thresholdAction)(siteId, Number(value.trim() || NaN));
          if (result.ok) return toast({ title: t("costs.threshold.saved") });
          setError(result.error);
          document.getElementById(ID)?.focus();
        });
      }}
    >
      <Field id={ID} label={t("costs.threshold.label")} help={t("costs.threshold.help")} inputMode="numeric" autoComplete="off" required maxLength={4} value={value} onChange={(event) => setValue(event.target.value)} error={error && t(`errors.${error}`)} />
      <Button type="submit" variant="secondary" size="sm" pending={pending}>{t("common.save")}</Button>
    </form>
  );
}
