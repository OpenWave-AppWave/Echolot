"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";

/** The sheet of the answer in the address of the page. Closing it goes back to the list, to the link that opened it. */
export function AnswerSheet({ id, name, title, about, back, list = "answers-list", children }: { id: string; name: string; title: ReactNode; about: string; back: string; /** What has the focus after an answer that has no link on the page. */ list?: string; children: ReactNode }) {
  const router = useRouter();
  const [open, setOpen] = useState(true);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent
        className="w-full sm:max-w-xl"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          // Left by the browser's own Back: the address is already another one.
          if (open) return;
          // An answer of an older run, or one behind the filter, has no link in the list.
          document.getElementById(document.getElementById(`read-${id}`) ? `read-${id}` : list)?.focus();
          router.replace(back, { scroll: false });
        }}
      >
        <SheetHeader className="pr-14">
          <SheetTitle className="[overflow-wrap:anywhere]">{title}</SheetTitle>
          <SheetDescription>{about}</SheetDescription>
        </SheetHeader>
        {/* It holds no control when an answer has no source, and still has to scroll by keyboard. */}
        <div tabIndex={0} role="region" aria-label={name} className="grid content-start gap-6 overflow-y-auto px-4 pt-3 pb-6 focus-visible:-outline-offset-2">
          {children}
        </div>
      </SheetContent>
    </Sheet>
  );
}
