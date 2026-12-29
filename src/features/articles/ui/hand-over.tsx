"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Field } from "@/components/field";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import type { ArticleActions } from "./kinds";
import { useAct } from "./use-act";

type Files = { html: string; markdown: string; data: string; file: string; name: string };

/** An approved text to take to the website, in the form its editor takes. */
export function HandOver({ files }: { files: Files }) {
  const t = useTranslations();
  const toast = useToast();
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ title: t("common.copied") });
    } catch {
      toast({ variant: "error", title: t("common.copyFailed") });
    }
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([files.file], { type: "text/markdown;charset=utf-8" }));
    Object.assign(document.createElement("a"), { href: url, download: `${files.name}.md` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className="flex flex-wrap gap-2">
      <Button type="button" onClick={() => copy(files.html)}>{t("articles.hand.html")}</Button>
      <Button type="button" variant="secondary" onClick={() => copy(files.markdown)}>{t("articles.hand.markdown")}</Button>
      <Button type="button" variant="secondary" onClick={() => copy(files.data)}>{t("articles.hand.data")}</Button>
      <Button type="button" variant="secondary" onClick={download}>{t("articles.hand.file")}</Button>
    </div>
  );
}

export function FindIt({ siteId, id, typed, works, actions }: { siteId: string; id: string; typed: string | null; works: boolean; actions: Pick<ArticleActions, "work"> }) {
  const t = useTranslations("articles.find");
  const [pending, act] = useAct();
  const [url, setUrl] = useState(typed ?? "");
  return (
    <form method="post" noValidate className="grid max-w-xl gap-3" onSubmit={(event) => { event.preventDefault(); act(() => actions.work(siteId, id, "find", url), t("started")); }}>
      <Field id="article-url" type="url" inputMode="url" autoComplete="off" maxLength={2048} label={t("url")} help={t("help")} value={url} onChange={(event) => setUrl(event.target.value)} />
      <div><Button type="submit" variant="secondary" pending={pending || works}>{t("button")}</Button></div>
    </form>
  );
}
