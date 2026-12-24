"use client";

import { usePathname } from "next/navigation";
import type { ComponentProps } from "react";
import { SectionTabs } from "@/components/section-tabs";

/** The sections of a site. The settings are no section: on their pages no tab is the current one. */
export function SiteTabs(props: Omit<ComponentProps<typeof SectionTabs>, "current">) {
  const isSettings = usePathname().startsWith(`${props.tabs[0].href}/settings`);
  return <SectionTabs {...props} current={isSettings ? "" : undefined} />;
}
