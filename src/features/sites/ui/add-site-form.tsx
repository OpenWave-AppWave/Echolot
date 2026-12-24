"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { settle } from "@/lib/settle";
import { addSiteAction } from "../actions/sites";

export function AddSiteForm() {
  const t = useTranslations();
  const [address, setAddress] = useState("");
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  const submit = async () => {
    setError(undefined);
    const result = await settle(addSiteAction)(address);
    // On success the action itself opens the next screen.
    if (result && !result.ok) {
      setError(t(`errors.${result.error}`));
      document.getElementById("address")?.focus();
    }
  };
  return (
    <form
      method="post"
      noValidate
      className="grid max-w-xl justify-items-start gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(submit);
      }}
    >
      <div className="w-full">
        <Field id="address" type="url" inputMode="url" autoComplete="url" autoCapitalize="none" spellCheck={false} maxLength={2048} label={t("addSite.address")} help={t("addSite.addressHelp")} value={address} error={error} onChange={(event) => setAddress(event.target.value)} />
      </div>
      <Button type="submit" pending={pending}>
        {t("addSite.button")}
      </Button>
    </form>
  );
}
