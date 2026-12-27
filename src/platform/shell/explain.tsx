import { useFormatter, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { cn } from "cn";

/** How something is counted or checked: closed until it is asked for. */
export function Explain({ label, isWide, children }: { /** "How it is counted" when left out. */ label?: string; /** It holds a table; only its sentences keep the width of text. */ isWide?: boolean; children: ReactNode }) {
  const t = useTranslations("figure");
  return (
    <details className="text-sm">
      <summary className="w-fit cursor-pointer py-0.5">{label ?? t("open")}</summary>
      <div className={cn("grid gap-2 pt-1 text-text-secondary", isWide ? "min-w-0 grid-cols-1 [&>p]:max-w-[56ch]" : "max-w-[56ch]")}>{children}</div>
    </details>
  );
}

/** A part of a page that is not needed at first sight, closed under its name and how much there is in it. */
export function Closed({ title, count, open, id, children }: { title: string; count?: number; /** The address asks for what is in it. */ open?: boolean; id?: string; children: ReactNode }) {
  const format = useFormatter();
  return (
    <details id={id} open={open} className="min-w-0 border-t border-border pt-3">
      <summary className="w-fit cursor-pointer py-0.5"><h2 className="inline text-base font-medium">{title}{count !== undefined && ` (${format.number(count)})`}</h2></summary>
      <div className="grid min-w-0 grid-cols-1 gap-6 pt-3">{children}</div>
    </details>
  );
}
