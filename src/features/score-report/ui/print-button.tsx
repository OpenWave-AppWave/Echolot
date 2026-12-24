"use client";

import { useTranslations } from "next-intl";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";

/** Opens the print of the browser, which also saves a PDF. Paper is light: a dark page is light while it prints, however the print was started. */
export function PrintButton() {
  const t = useTranslations("report");
  useEffect(() => {
    const page = document.documentElement;
    let was: string | null = null;
    const before = () => {
      if (!page.classList.contains("dark")) return;
      was = page.style.colorScheme;
      page.classList.remove("dark");
      page.style.colorScheme = "light";
    };
    const after = () => {
      if (was === null) return;
      page.classList.add("dark");
      page.style.colorScheme = was;
      was = null;
    };
    addEventListener("beforeprint", before);
    addEventListener("afterprint", after);
    return () => {
      after();
      removeEventListener("beforeprint", before);
      removeEventListener("afterprint", after);
    };
  }, []);
  return <Button variant="secondary" onClick={() => print()}>{t("pdf")}</Button>;
}
