"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState, useTransition } from "react";
import { Field } from "@/components/field";
import { FormMessage } from "@/components/form-message";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { focusContent, focusIfLost, settle } from "@/lib/settle";
import { reasonText } from "@/platform/providers/reasons";
import { Confirm } from "@/platform/shell/confirm";
import type { Variant } from "../access";
import { connectBingAction, connectBingByLinkAction, disconnectBingAction } from "../actions/connect";

type Door = { siteId: string; token?: undefined } | { token: string; siteId?: undefined };

/** A pasted key is checked at Bing and connects the site at once. Only when Bing has it under another address does a person choose first. */
export function BingForm({ variant, ...door }: Door & { variant: "default" | "secondary" }) {
  const t = useTranslations();
  const toast = useToast();
  /** Kept here until the site is connected: the server stores no key that was not confirmed. */
  const [key, setKey] = useState("");
  const [variants, setVariants] = useState<Variant[]>();
  const [chosen, setChosen] = useState("");
  const [error, setError] = useState<{ text: string; key: boolean }>();
  const [pending, startTransition] = useTransition();
  // Its error stands under the field and is read when the field is entered.
  useEffect(() => {
    if (error?.key) document.getElementById("bing-key")?.focus();
  }, [error]);
  useEffect(() => {
    if (variants) document.getElementById("bing-variant")?.focus();
  }, [variants]);
  const submit = () =>
    startTransition(async () => {
      setError(undefined);
      if (!key.trim()) return setError({ text: t("bing.pasteFirst"), key: true });
      if (variants && !chosen) return setError({ text: t("bing.chooseFirst"), key: false });
      const values = { key: key.trim(), ...(chosen && { chosen }) };
      const result = await (door.token === undefined ? settle(connectBingAction)(door.siteId, values) : settle(connectBingByLinkAction)(door.token, values));
      if (!result.ok) return setError({ text: "detail" in result && result.detail ? t("bing.notChecked", { reason: reasonText(t, result.detail) }) : t(`errors.${result.error}`), key: result.error.startsWith("bing_") });
      if (result.variants) return setVariants(result.variants);
      setKey("");
      setVariants(undefined);
      toast({ title: t("bing.connectedToast") });
      focusContent();
    });
  return (
    <form
      method="post"
      className="grid max-w-md gap-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Field
        id="bing-key" type="password" label={t("bing.key")} help={t("bing.keyHelp")} autoComplete="new-password" spellCheck={false} maxLength={254} value={key} error={error?.key ? error.text : undefined}
        onChange={(event) => {
          setKey(event.target.value);
          setVariants(undefined);
          setChosen("");
        }}
      />
      {variants && (
        <div className="grid gap-1.5">
          <p className="text-sm">{t("bing.otherAddress")}</p>
          <Label htmlFor="bing-variant">{t("bing.which")}</Label>
          <Select id="bing-variant" options={variants.map(({ url, matches }) => ({ value: url, label: url, hint: matches ? undefined : t("google.otherAddress") }))} value={chosen} onValueChange={setChosen} placeholder={t("bing.choose")} />
        </div>
      )}
      <FormMessage error={error?.key ? undefined : error?.text} />
      <div>
        <Button type="submit" variant={variant} pending={pending} pendingLabel={t("bing.checking")}>
          {t(variants ? "bing.connect" : "bing.check")}
        </Button>
      </div>
    </form>
  );
}

export function DisconnectBing({ siteId }: { siteId: string }) {
  const t = useTranslations();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  // Runs when the step has ended, also when it took this button with it.
  useEffect(() => (pending ? focusIfLost : undefined), [pending]);
  const run = () =>
    startTransition(async () => {
      const result = await settle(disconnectBingAction)(siteId);
      toast(result.ok ? { title: t("bing.disconnected") } : { title: t(`errors.${result.error}`), variant: "error" });
    });
  return <Confirm trigger={<Button type="button" variant="ghost" size="sm" pending={pending}>{t("bing.disconnect")}</Button>} question={t("bing.disconnectTitle")} body={t("bing.disconnectBody")} yes={t("bing.disconnect")} onYes={run} />;
}
