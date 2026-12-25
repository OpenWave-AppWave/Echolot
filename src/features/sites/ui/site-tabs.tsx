"use client";

import { usePathname } from "next/navigation";
import { type ComponentProps, useEffect, useRef } from "react";
import { SectionTabs } from "@/components/section-tabs";

/** The sections of a site. The settings are no section: on their pages no tab is the current one. */
export function SiteTabs(props: Omit<ComponentProps<typeof SectionTabs>, "current">) {
  const pathname = usePathname();
  const box = useRef<HTMLDivElement>(null);
  // The row scrolls on a phone: the current tab must not stay out of sight. Only the row moves, never the page.
  useEffect(() => {
    const tab = box.current?.querySelector<HTMLElement>("[aria-current=page]");
    const row = tab?.closest("ul");
    if (tab && row) row.scrollLeft = tab.offsetLeft - (row.clientWidth - tab.offsetWidth) / 2;
  }, [pathname]);
  return (
    <div ref={box} className="min-w-0">
      <SectionTabs {...props} current={pathname.startsWith(`${props.tabs[0].href}/settings`) ? "" : undefined} />
    </div>
  );
}
