// Synced from design-system/ by design-system/sync.mjs. Do not edit here: change the design system and sync.
import { cn } from "cn";

export type RankItem = {
  key: string;
  name: string;
  /** What kind of thing it is, in the quiet colour. */
  detail?: string;
  count: number;
  /** The count with its unit, as it is read: "31 cytowań". */
  text: string;
  /** The word that marks the reader's own item: "Twoja strona". */
  own?: string;
  href?: string;
};

/** The greatest first, equal ones in the order they came, each with its share of the greatest. */
export function rankRows<R extends { count: number }>(items: R[]) {
  const rows = items.toSorted((a, b) => b.count - a.count);
  const most = rows[0]?.count ?? 0;
  return rows.map((row) => ({ ...row, share: most > 0 ? Math.max(0, row.count) / most : 0 }));
}

/**
 * RankBars: 3 to 12 named things by how often each occurs. The bar is drawn to scale from the greatest, and the count with
 * its unit stands at its end, so there is no axis, legend or gridline. The reader's own item has a word and the live
 * colour. A long name is cut on screen only: its whole text stays for screen readers and in the tooltip of the browser.
 * States: idle · hover of a linked row (accent fill) · focus (ring) · none (`emptyNote`, one sentence). No motion.
 */
export function RankBars({ label, items, emptyNote, className }: { label: string; items: RankItem[]; emptyNote: string; className?: string }) {
  if (!items.length) return <p className={cn("text-sm text-text-secondary", className)}>{emptyNote}</p>;
  return (
    <div className={cn("@container/rank", className)}>
      <ol aria-label={label} className="grid gap-y-3 @xl/rank:gap-y-0">
        {rankRows(items).map(({ key, name, detail, text, own, href, share }) => (
          <li key={key} className="relative grid gap-x-6 gap-y-1.5 @xl/rank:min-h-10 @xl/rank:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] @xl/rank:items-center">
            <p className="flex min-w-0 items-baseline gap-x-2 text-sm">
              {href ? (
                <a href={href} title={name} className="truncate font-medium outline-offset-2 after:absolute after:-inset-x-2 after:inset-y-0 after:transition-colors after:duration-(--duration-hover) hover:after:bg-foreground/5">
                  {name}
                </a>
              ) : (
                <span title={name} className="truncate font-medium">{name}</span>
              )}
              {own && <span className="shrink-0 text-xs font-medium text-brand-ink">{own}</span>}
              {detail && <span className="shrink-0 text-xs text-muted-foreground">{detail}</span>}
            </p>
            <p className="flex items-center gap-x-2 text-xs whitespace-nowrap tabular-nums">
              {/* The room for the text is kept free, so the longest bar does not push it out. */}
              {share > 0 && <span aria-hidden className={cn("h-2 shrink-0", own ? "bg-brand-ink" : "bg-chart-5")} style={{ width: `max(2px, calc((100% - 8rem) * ${share}))` }} />}
              {text}
            </p>
          </li>
        ))}
      </ol>
    </div>
  );
}
