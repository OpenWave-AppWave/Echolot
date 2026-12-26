"use client";

import { useTranslations } from "next-intl";
import { type ComponentProps, useState, useTransition } from "react";
import { Field } from "@/components/field";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import type { Result } from "@/platform/auth/access";

type Props = {
  id: string;
  label: string;
  /** What stands in the field at first. */
  amount: string;
  variant?: ComponentProps<typeof Button>["variant"];
  /** The words of the button, for the amount that is typed. */
  submit: (limit: number) => string;
  save: (limit: number) => Promise<Result>;
  /** What is said when it is saved. */
  saved: string;
  onSaved?: () => void;
};

/** An amount of dollars that the language model may not pass. */
export function LimitForm({ id, label, amount, variant, submit, save, saved, onSaved }: Props) {
  const t = useTranslations("errors");
  const toast = useToast();
  const [value, setValue] = useState(amount);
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
          const result = await save(limit);
          if (!result.ok) return setError(result.error);
          toast({ title: saved });
          onSaved?.();
        });
      }}
    >
      <Field id={id} label={label} inputMode="decimal" autoComplete="off" required maxLength={10} value={value} onChange={(event) => setValue(event.target.value)} error={error && t(error)} />
      <Button type="submit" variant={variant} pending={pending}>{submit(limit)}</Button>
    </form>
  );
}
