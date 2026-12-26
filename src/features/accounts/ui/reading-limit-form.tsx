"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Field } from "@/components/field";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { settle } from "@/lib/settle";
import { saveReadingLimitAction } from "../actions/tools";

export function ReadingLimitForm({ limit }: { limit: string }) {
  const t = useTranslations();
  const toast = useToast();
  const [value, setValue] = useState(limit);
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  return (
    <form
      method="post"
      className="grid justify-items-start gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(async () => {
          setError(undefined);
          // The comma of a Polish keyboard. What is no number is refused by the server.
          const result = await settle(saveReadingLimitAction)(Number(value.trim().replace(",", ".")));
          if (result.ok) toast({ title: t("tools.readingLimit.saved") });
          else setError(result.error);
        });
      }}
    >
      <Field id="reading-limit" label={t("tools.readingLimit.field")} inputMode="decimal" autoComplete="off" required maxLength={10} value={value} onChange={(event) => setValue(event.target.value)} error={error && t(`errors.${error}`)} />
      <Button type="submit" variant="secondary" pending={pending}>{t("tools.readingLimit.save")}</Button>
    </form>
  );
}
