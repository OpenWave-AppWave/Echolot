"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import type { ArticleActions } from "./kinds";
import { useAct } from "./use-act";

const REASONS = ["no_experience", "answered_elsewhere", "not_for_us", "other"] as const;

/** No article comes of it. The reason stays with the question. */
export function Close({ siteId, id, actions }: { siteId: string; id: string; actions: Pick<ArticleActions, "close"> }) {
  const t = useTranslations("articles");
  const [reason, setReason] = useState<string>(REASONS[0]);
  const [pending, act] = useAct();
  return (
    <form method="post" className="grid max-w-xl gap-4" onSubmit={(event) => {
      event.preventDefault();
      const note = `${new FormData(event.currentTarget).get("note") ?? ""}`;
      act(() => actions.close(siteId, id, { reason, note }), t("close.done"));
    }}>
      <div className="grid gap-1.5"><Label htmlFor="close-reason">{t("close.reason")}</Label><Select id="close-reason" value={reason} onValueChange={setReason} options={REASONS.map((value) => ({ value, label: t(`closed.${value}`) }))} /></div>
      <Field id="close-note" name="note" maxLength={500} label={t("close.note")} />
      <div><Button type="submit" variant="secondary" pending={pending}>{t("close.button")}</Button></div>
    </form>
  );
}

export function Revise({ siteId, id, isNeeded, actions }: { siteId: string; id: string; isNeeded: boolean; actions: Pick<ArticleActions, "revise"> }) {
  const t = useTranslations("articles.revise");
  const [pending, act] = useAct();
  return <div className="grid justify-items-start gap-2"><Button type="button" variant={isNeeded ? "default" : "secondary"} pending={pending} onClick={() => act(() => actions.revise(siteId, id))}>{t("button")}</Button><p className="max-w-[56ch] text-xs text-muted-foreground">{t("help")}</p></div>;
}
