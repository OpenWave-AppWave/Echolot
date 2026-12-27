"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useTransition } from "react";
import { Button } from "@/components/ui/button";

const EVERY_MS = 15_000;

/** Looks again by itself while the tutorial is open, seen and not done. `button`: a press looks at once. */
export function Watch({ done, button }: { done: boolean; button: boolean }) {
  const t = useTranslations("guides");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  useEffect(() => {
    if (done) return;
    // A refresh with no network would end on the browser's error page.
    const timer = setInterval(() => document.visibilityState === "visible" && navigator.onLine && router.refresh(), EVERY_MS);
    return () => clearInterval(timer);
  }, [done, router]);
  if (done || !button) return null;
  return (
    <Button type="button" variant="secondary" className="justify-self-start" pending={pending} onClick={() => navigator.onLine && startTransition(() => router.refresh())}>
      {t("check")}
    </Button>
  );
}
