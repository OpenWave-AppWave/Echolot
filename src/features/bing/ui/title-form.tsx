"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState, useTransition } from "react";
import { Field } from "@/components/field";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { focusIfLost, settle } from "@/lib/settle";
import { keepTitleAction } from "../actions/by-hand";

/** The title a person sees in the panel of Bing for one page. */
export function TitleForm({ siteId, pageId, url }: { siteId: string; pageId: string; url: string }) {
  const t = useTranslations();
  const toast = useToast();
  const [said, setSaid] = useState("");
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  const id = `bing-title-${pageId}`;
  useEffect(() => {
    if (error) document.getElementById(id)?.focus();
  }, [error, id]);
  // A title that agrees takes its form away.
  useEffect(() => (pending ? focusIfLost : undefined), [pending]);
  const submit = () =>
    startTransition(async () => {
      setError(undefined);
      const result = await settle(keepTitleAction)(siteId, pageId, said);
      if (!result.ok) return setError(t(`errors.${result.error}`));
      setSaid("");
      toast({ title: t("bing.titles.kept") });
    });
  return (
    <form
      method="post"
      className="mt-2 grid max-w-md gap-2"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Field id={id} label={t("bing.titles.field")} aria-label={`${t("bing.titles.field")}: ${url}`} autoComplete="off" maxLength={1000} value={said} error={error} onChange={(event) => setSaid(event.target.value)} />
      <div>
        <Button type="submit" variant="secondary" size="sm" pending={pending}>{t("bing.titles.compare")}<span className="sr-only">: {url}</span></Button>
      </div>
    </form>
  );
}
