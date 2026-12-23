"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { FlowMap, type FlowPart, type FlowResult, type FlowSource, type FlowStep } from "@/components/flow-map";
import { type TimelineEntryProps, TimelineList } from "@/components/timeline-list";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";

type Closed<T> = T extends unknown ? Omit<T, "onOpen"> : never;
type Part<T> = Omit<FlowPart<never>, "rows"> & { rows: Closed<T>[] };
/** What a row opens into: how it stands, when it happens next, and its last events. */
export type Evidence = { name: string; about: string; facts: string[]; events: ({ id: string } & Pick<TimelineEntryProps, "at" | "time" | "marker" | "title">)[] };

/** The flow map with the sheet its rows open. Everything it says comes ready from the server. */
export function FlowView({ still, sources, work, results, evidence }: { still: boolean; sources: Part<FlowSource>; work: Part<FlowStep>; results: Part<FlowResult>; evidence: Record<string, Evidence> }) {
  const t = useTranslations("runs");
  const [shown, setShown] = useState<string | null>(null);
  const [opened, setOpened] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const open = <T extends { id: string }>(row: T) => ({
    ...row,
    onOpen: (button: HTMLButtonElement) => {
      opener.current = button;
      setShown(row.id);
      setOpened(true);
    },
  });
  const seen = shown === null ? undefined : evidence[shown];
  return (
    <>
      <FlowMap
        label={t("map.label")}
        still={still}
        sources={{ ...sources, rows: sources.rows.map(open) as FlowSource[] }}
        work={{ ...work, rows: work.rows.map(open) as FlowStep[] }}
        results={{ ...results, rows: results.rows.map(open) as FlowResult[] }}
      />
      <Sheet open={opened && seen !== undefined} onOpenChange={setOpened}>
        <SheetContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            opener.current?.focus();
          }}
        >
          <SheetHeader>
            <SheetTitle>{seen?.name}</SheetTitle>
            <SheetDescription>{seen?.about}</SheetDescription>
          </SheetHeader>
          {seen && (
            <div className="grid gap-5 overflow-y-auto px-4 pb-4">
              <ul className="grid gap-1.5 text-sm">
                {seen.facts.map((fact) => (
                  <li key={fact}>{fact}</li>
                ))}
              </ul>
              {seen.events.length > 0 && <TimelineList label={t("lastEvents")} items={seen.events} />}
            </div>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
