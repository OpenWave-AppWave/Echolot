import { useTranslations } from "next-intl";
import { cn } from "cn";
import { wordBeforeDifference } from "@/lib/text";
import type { siteChange } from "@/platform/db/schema";

type Change = Pick<typeof siteChange.$inferSelect, "field" | "before" | "after">;

/** Both versions of what changed, a stranger's text. `isShort`: on one line, cut where the room ends. */
export function BeforeAfter({ change: { field, before, after }, language, isShort = false }: { change: Change; language: string | null; isShort?: boolean }) {
  const t = useTranslations("audit");
  const said = (value: string | null) => (field === "price" ? value?.toUpperCase() : value) || t("nothing");
  const lang = (value: string | null) => (value && field !== "robots" && field !== "sitemap" && field !== "jsonld" ? (language ?? undefined) : undefined);
  // No more than the line can show: the rest would only be read aloud.
  const cut = (value: string) => (value.length > 40 ? `${value.slice(0, 39).trimEnd()}…` : value);
  if (isShort) {
    // Two long texts that begin alike would be cut to the same words.
    const [old, now] = [said(before), said(after)];
    const from = Math.max(old.length, now.length) > 20 ? wordBeforeDifference(old, now) : 0;
    const shown = (value: string) => (from ? `…${cut(value.slice(from))}` : cut(value));
    return (
      <span className="flex min-w-0 items-baseline gap-1.5 text-text-secondary">
        <span className="sr-only">{t("before")}: </span>
        <span lang={lang(before)} className="line-clamp-1 max-w-1/2 [overflow-wrap:anywhere]">{shown(old)}</span>
        <span aria-hidden>→</span>
        <span className="sr-only">{t("after")}: </span>
        <span lang={lang(after)} className="line-clamp-1 min-w-0 text-foreground [overflow-wrap:anywhere]">{shown(now)}</span>
      </span>
    );
  }
  return (
    <dl className="grid gap-1 text-sm [overflow-wrap:anywhere]">
      {([["before", before], ["after", after]] as const).map(([name, value]) => (
        <div key={name} className="flex gap-2">
          <dt className="w-12 shrink-0 text-muted-foreground">{t(name)}</dt>
          {/* Lines of a file stay lines. */}
          <dd lang={lang(value)} className={cn("min-w-0", (field === "robots" || field === "sitemap") && "whitespace-pre-line")}>{said(value)}</dd>
        </div>
      ))}
    </dl>
  );
}
