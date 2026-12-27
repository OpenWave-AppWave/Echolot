"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState, useTransition } from "react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";

/** A sheet that stands in the address of the page. Closing it goes back to the list, to the link that opened it. */
export function AddressSheet({ id, name, title, about, back, list = "answers-list", children }: { id: string; name: string; title: ReactNode; about: string; back: string; /** What has the focus after a sheet that has no link on the page. */ list?: string; children: ReactNode }) {
  const router = useRouter();
  const [open, setOpen] = useState(true);
  const opener = useRef<Element | null>(null);
  const awaitsLink = useRef(false);
  // The link may stand in a card that was left out while the sheet was open. The page has it again once this sheet is gone.
  useEffect(
    () => () => {
      // Not taken from whoever has moved on meanwhile.
      if (awaitsLink.current && (document.activeElement === document.body || document.activeElement?.id === list)) document.getElementById(`read-${id}`)?.focus();
    },
    [id, list],
  );
  const [isLeaving, leave] = useTransition();
  const [wasLeaving, setWasLeaving] = useState(false);
  // Asked for again while the address was still changing: the same sheet stays on the page, so it opens again.
  if (isLeaving !== wasLeaving) {
    setWasLeaving(isLeaving);
    if (!isLeaving) setOpen(true);
  }
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent
        className="w-full sm:max-w-xl"
        onOpenAutoFocus={() => {
          opener.current = document.activeElement;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          // Left by the browser's own Back: the address is already another one.
          if (open) return;
          // What is behind a filter has no link in the list.
          const from = opener.current;
          if (from instanceof HTMLElement && from !== document.body && from.isConnected) from.focus();
          else {
            const link = document.getElementById(`read-${id}`);
            awaitsLink.current = !link;
            (link ?? document.getElementById(list))?.focus();
          }
          leave(() => router.replace(back, { scroll: false }));
        }}
      >
        <SheetHeader className="pr-14">
          <SheetTitle className="[overflow-wrap:anywhere]">{title}</SheetTitle>
          <SheetDescription>{about}</SheetDescription>
        </SheetHeader>
        {/* It may hold no control, and still has to scroll by keyboard. */}
        <div tabIndex={0} role="region" aria-label={name} className="grid content-start gap-6 overflow-y-auto px-4 pt-3 pb-6 focus-visible:-outline-offset-2">
          {children}
        </div>
      </SheetContent>
    </Sheet>
  );
}
