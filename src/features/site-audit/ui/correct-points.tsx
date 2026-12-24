"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { FormMessage } from "@/components/form-message";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { settle } from "@/lib/settle";
import { correctCardAction } from "../actions/correct-card";
import type { READ_CRITERIA } from "../content/prompt";

/** The model proposes points for this criterion; a person may give others. No toast here: Escape would close it before the sheet. */
export function CorrectPoints({ siteId, cardId, criterion, points, corrected }: { siteId: string; cardId: string; criterion: (typeof READ_CRITERIA)[number]; points: 0 | 1 | 2 | null; corrected: boolean }) {
  const [t, all] = [useTranslations("audit"), useTranslations()];
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const field = `points-${cardId}-${criterion}`;
  const send = (next: 0 | 1 | 2 | null) =>
    start(async () => {
      const result = await settle(() => correctCardAction(siteId, { cardId, criterion, points: next }))();
      setError(result.ok ? undefined : result.error);
      setSaved(result.ok);
      // The button that took the change back is gone with it.
      if (result.ok && next === null) document.getElementById(field)?.focus();
    });
  const about = t(`criteria.${criterion}`);
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-44">
          <Select id={field} value="" placeholder={t(pending ? "card.saving" : "card.change")} aria-label={t("card.changeOf", { about })} options={([0, 1, 2] as const).filter((one) => one !== points).map((one) => ({ value: `${one}`, label: t("card.points", { points: one, all: 2 }) }))} onValueChange={(value) => value && !pending && send(Number(value) as 0 | 1 | 2)} />
        </div>
        {corrected && <Button type="button" size="sm" variant="ghost" pending={pending} aria-label={t("card.takeBackOf", { about })} onClick={() => send(null)}>{t("card.takeBack")}</Button>}
      </div>
      <FormMessage error={error && all(`errors.${error}`)} success={saved && !pending ? t("card.saved") : null} />
    </div>
  );
}
