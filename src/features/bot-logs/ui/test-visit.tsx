"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";
import { CopyField } from "@/components/copy-field";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { focusIfLost, settle } from "@/lib/settle";
import { startTestAction } from "../actions/test";
import type { TestVisit as Test } from "../test-visit";

const EVERY_MS = 10_000;

/** One visit that the person asks ChatGPT for proves the connection. `said`: how the last test stands, in words. */
export function TestVisit({ siteId, address, state, said, isWarning }: { siteId: string; address: string; state: Test["state"]; said: string | null; isWarning: boolean }) {
  const [t, all, toast, router] = [useTranslations("botLogs.test"), useTranslations(), useToast(), useRouter()];
  const [pending, startTransition] = useTransition();
  const isWaiting = state === "pending";
  useEffect(() => {
    if (!isWaiting) return;
    // A refresh with no network would end on the browser's error page.
    const timer = setInterval(() => document.visibilityState === "visible" && navigator.onLine && router.refresh(), EVERY_MS);
    return () => clearInterval(timer);
  }, [isWaiting, router]);
  // The button goes away once the wait has begun.
  useEffect(() => (pending ? focusIfLost : undefined), [pending]);
  const start = () =>
    startTransition(async () => {
      const result = await settle(startTestAction)(siteId);
      if (!result.ok) toast({ title: all(`errors.${result.error}`), variant: "error" });
    });
  return (
    <section className="grid max-w-2xl min-w-0 justify-items-start gap-3 text-sm" data-testid="logs-test" data-state={state}>
      <h3 className="font-medium">{t("title")}</h3>
      {state !== "arrived" && (
        <>
          {/* While the test waits, the button is gone. */}
          <p className="text-text-secondary">{t(isWaiting ? "askNow" : "ask")}</p>
          <div className="w-full"><CopyField value={t("prompt", { address })} label={t("question")} /></div>
        </>
      )}
      {/* Always there, so that a screen reader says the text when it changes. */}
      <p role="status" className={`[overflow-wrap:anywhere] empty:sr-only ${isWarning && said ? "text-warning" : ""}`}>{said}</p>
      {!isWaiting && <Button type="button" variant="secondary" pending={pending} onClick={start}>{t("start")}</Button>}
    </section>
  );
}
