"use client";

import Link from "next/link";
import { type ReactNode, useEffect, useRef } from "react";
import { cn } from "cn";
import { buttonVariants } from "@/components/ui/button";

/** Brings more rows of a list. The button moves away or is gone, so the keyboard goes on from `next`, the first row it brought. Without `next` there are no more. */
export function ShowMore({ href, next, className, children }: { href: string; /** The id of its element that takes the focus. */ next?: string; className?: string; children: ReactNode }) {
  const asked = useRef<string>(undefined);
  useEffect(() => {
    const row = asked.current && document.getElementById(asked.current);
    if (!row) return;
    asked.current = undefined;
    row.focus();
  });
  return next && <Link href={href} scroll={false} onClick={() => void (asked.current = next)} className={cn(buttonVariants({ variant: "secondary" }), "justify-self-start", className)}>{children}</Link>;
}
