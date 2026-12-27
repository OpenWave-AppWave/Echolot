"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Gauge } from "@/components/gauge";
import { Button } from "@/components/ui/button";
import { settle } from "@/lib/settle";
import { saveStepAction } from "../actions/step";
import type { GuideKey } from "../types";

/** One step on screen. The others stay mounted, so that what was typed in one is there on the way back. */
export function Stepper({ guide, siteId, saved, steps }: { guide: GuideKey; siteId: string | null; saved: number; steps: ReactNode[] }) {
  const t = useTranslations("guides");
  const [step, setStep] = useState(Math.min(saved, steps.length));
  const shown = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  useEffect(() => {
    if (moved.current) shown.current?.focus();
  }, [step]);
  const go = (next: number) => {
    moved.current = true;
    setStep(next);
    // Not waited for: a step that was not saved only opens one earlier on another device.
    void settle(saveStepAction)(siteId, guide, next);
  };
  const of = t("step", { step, count: steps.length });
  return (
    <div className="grid min-w-0 gap-3">
      {steps.length > 1 && (
        <div className="grid gap-1.5">
          <p className="text-xs text-text-secondary">{of}</p>
          <Gauge value={step} of={steps.length} />
        </div>
      )}
      {steps.map((content, i) => (
        <div key={i} ref={i === step - 1 ? shown : undefined} hidden={i !== step - 1} tabIndex={-1} role="group" aria-label={of} className="grid min-w-0 gap-3 text-sm">
          {content}
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        {step > 1 && (
          <Button type="button" variant="ghost" onClick={() => go(step - 1)}>
            {t("back")}
          </Button>
        )}
        {/* On the last step the control in it has the primary button. */}
        {step < steps.length && (
          <Button type="button" onClick={() => go(step + 1)}>
            {t("next")}
          </Button>
        )}
      </div>
    </div>
  );
}
