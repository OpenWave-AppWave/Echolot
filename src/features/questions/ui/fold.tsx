"use client";

import { type ReactNode, useState } from "react";

/** What is not the step: closed until it is asked for. One that was asked to open stays open when the reason is gone. */
export function Fold({ title, isOpen = false, children }: { title: string; isOpen?: boolean; children: ReactNode }) {
  const [wasAsked, setWasAsked] = useState(isOpen);
  if (isOpen && !wasAsked) setWasAsked(true);
  return (
    <details open={wasAsked} className="border-t border-border">
      <summary className="cursor-pointer py-3">
        <h2 className="inline text-base font-medium">{title}</h2>
      </summary>
      <div className="grid min-w-0 gap-6 pb-5">{children}</div>
    </details>
  );
}
