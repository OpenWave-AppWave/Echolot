"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Textarea } from "@/components/textarea";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { Answer, ArticleActions } from "./kinds";
import { useAct } from "./use-act";

/** What only a person knows. `isFirst`: nothing is written yet, so the draft follows; later the answers are material for the check. */
export function Asks({ siteId, id, asks, isFirst, lang, actions }: { siteId: string; id: string; asks: Answer[]; isFirst: boolean; lang: string | undefined; actions: Pick<ArticleActions, "saveAnswers" | "work"> }) {
  const t = useTranslations("articles");
  const [said, setSaid] = useState(asks);
  const [pending, act] = useAct();
  const [writing, write] = useAct();
  const [isMissing, setIsMissing] = useState(false);
  const set = (key: string, more: Partial<Answer>) => setSaid((all) => all.map((one) => (one.key === key ? { ...one, ...more } : one)));
  const open = said.find((one) => !one.answer.trim() && (!one.isUnknown || one.key === "case"));
  return (
    <form method="post" noValidate className="grid max-w-2xl gap-6" onSubmit={(event) => {
      event.preventDefault();
      setIsMissing(!!open);
      if (open) return void document.getElementById(`ask-${open.key}`)?.focus();
      write(async () => {
        const saved = await actions.saveAnswers(siteId, id, said);
        return saved.ok && isFirst ? actions.work(siteId, id, "write") : saved;
      }, t(isFirst ? "asks.started" : "asks.saved"));
    }}>
      {said.map((one) => (
        <div key={one.key} className="grid gap-1.5">
          <Textarea id={`ask-${one.key}`} rows={one.key === "case" ? 4 : 2} maxLength={2000} lang={lang} label={t(`ask.${one.key}`)} help={one.key === "case" ? t("asks.caseHelp") : undefined} value={one.answer} disabled={one.isUnknown}
            error={isMissing && open?.key === one.key ? t(one.key === "case" ? "asks.caseMissing" : "asks.missing") : undefined} onChange={(event) => set(one.key, { answer: event.target.value })} />
          {one.key !== "case" && <label className="flex min-h-6 items-center gap-2 text-sm text-text-secondary"><Checkbox checked={one.isUnknown} onChange={(event) => set(one.key, { isUnknown: event.target.checked, ...(event.target.checked && { answer: "" }) })} />{t("asks.unknown")}<span className="sr-only">: {t(`ask.${one.key}`)}</span></label>}
        </div>
      ))}
      <div className="grid gap-2">
        <div className="flex flex-wrap gap-2">
          <Button type="submit" pending={writing}>{t(isFirst ? "asks.write" : "asks.save")}</Button>
          {isFirst && <Button type="button" variant="secondary" pending={pending} onClick={() => act(() => actions.saveAnswers(siteId, id, said), t("asks.saved"))}>{t("asks.save")}</Button>}
        </div>
        {isFirst && <p className="text-xs text-muted-foreground">{t("asks.cost")}</p>}
      </div>
    </form>
  );
}
