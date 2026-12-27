import { useTranslations } from "next-intl";
import { cn } from "cn";

/** The order of the parts and of the words under them. Of another firm and nothing to compare with are no verdict about the firm. */
const PARTS = [["right", "bg-success"], ["wrong", "bg-destructive"], ["part", "bg-warning"], ["other", "bg-chart-5"], ["open", "bg-foreground/5"]] as const;

/** Every different statement of the assistants in exactly one part, as one bar with its counts in words. Nothing while there is no statement. */
export function FactBar(counts: Record<(typeof PARTS)[number][0], number>) {
  const t = useTranslations("analysis.said");
  const parts = PARTS.filter(([part]) => counts[part] > 0);
  if (!parts.length) return null;
  return (
    <div className="grid gap-2" data-testid="fact-bar">
      {/* Green and red are equally light, so a gap parts them for who sees no hue. */}
      <div aria-hidden className="flex h-2 gap-0.5 forced-color-adjust-none">
        {parts.map(([part, fill]) => <div key={part} className={cn("min-w-0.5 basis-0", fill)} style={{ flexGrow: counts[part] }} />)}
      </div>
      <p className="max-w-[56ch] text-sm text-text-secondary tabular-nums">{t("bar", counts)}</p>
    </div>
  );
}
