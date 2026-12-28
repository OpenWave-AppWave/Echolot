"use client";

import { usePathname } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { menuTitle } from "./loading-header";
import SiteLoading from "./loading";

/**
 * Shows the page that a link leads to from the moment of the click. Next.js does so by itself only while it holds the
 * loading state of that page, and every action and every stored event of a run takes all of them away: a click then did
 * nothing until the server answered. What was open stays mounted until the new page is here, with what was typed in it.
 */
export function Arriving({ children }: { children: ReactNode }) {
  const path = usePathname();
  const [way, setWay] = useState<{ from: string; to: string }>();
  // Arrived, there or elsewhere: coming back later is no waiting.
  if (way && way.from !== path) setWay(undefined);
  useEffect(() => {
    // One that a page held back, to ask about what is not saved, does not get here.
    const follow = (event: MouseEvent) => {
      const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>("a[href]");
      if (!link || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link.target || link.hasAttribute("download")) return;
      const [here, to] = [location.pathname, new URL(link.href)];
      const isOfSite = to.origin === location.origin && to.pathname.split("/", 3).join("/") === here.split("/", 3).join("/");
      // Back to where one still is, before the other page came: nothing is awaited any more.
      setWay(isOfSite && to.pathname !== here && menuTitle(to.pathname) ? { from: here, to: to.pathname } : undefined);
    };
    document.addEventListener("click", follow);
    return () => document.removeEventListener("click", follow);
  }, []);
  const isWaiting = way?.from === path;
  return (
    <>
      {isWaiting && <SiteLoading path={way.to} />}
      <div className={isWaiting ? "hidden" : "contents"}>{children}</div>
    </>
  );
}
