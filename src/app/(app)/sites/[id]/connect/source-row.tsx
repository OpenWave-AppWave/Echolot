"use client";

import { ChevronRight } from "lucide-react";
import { type ReactNode, useState } from "react";

/** One line of the connections with its card closed under it. `open`: as it stands at first; a card somebody works in stays open when its source changes. */
export function SourceRow({ id, open, summary, children }: { id: string; open: boolean; summary: ReactNode; children: ReactNode }) {
  const [isOpen] = useState(open);
  return (
    <li id={id} className="scroll-mt-20 border-b border-border">
      <details open={isOpen} className="group/source">
        <summary className="flex cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden">
          <div className="grid min-w-0 flex-1 divide-y divide-border">{summary}</div>
          <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-open/source:rotate-90 motion-reduce:transition-none" />
        </summary>
        <div className="grid grid-cols-1 min-w-0 gap-4 pt-1 pb-6">{children}</div>
      </details>
    </li>
  );
}
