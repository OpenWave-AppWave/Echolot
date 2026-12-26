"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Field } from "@/components/field";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { money } from "@/lib/metrics";
import { settle } from "@/lib/settle";
import { raiseLimitAction } from "../actions/raise";

/** `heading`: what has the focus once the form did its work and is gone. */
export function RaiseLimit({ siteId, runId, proposed, heading }: { siteId: string; runId: string; proposed: string; heading: string }) {
  const t = useTranslations();
  const format = useFormatter();
  const toast = useToast();
  const [value, setValue] = useState(proposed);
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  // The comma of a Polish keyboard. What is no number is refused by the server.
  const limit = Number(value.trim().replace(",", "."));
  return (
    <form
      method="post"
      className="grid justify-items-start gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(async () => {
          setError(undefined);
          const result = await settle(raiseLimitAction)(siteId, runId, limit);
          if (!result.ok) return setError(result.error);
          toast({ title: t("costs.raised") });
          document.getElementById(heading)?.focus();
        });
      }}
    >
      <Field id={`limit-${runId}`} label={t("costs.newLimit")} inputMode="decimal" autoComplete="off" required maxLength={10} value={value} onChange={(event) => setValue(event.target.value)} error={error && t(`errors.${error}`)} />
      <Button type="submit" pending={pending}>{limit > 0 ? t("costs.raiseTo", { limit: money(format, limit) }) : t("costs.raise")}</Button>
    </form>
  );
}
