"use client";

import { useTranslations } from "next-intl";
import { usePathname } from "next/navigation";
import { use } from "react";
import { PageHeader } from "@/components/page-header";
import { OpenSite } from "@/platform/shell/open-site";

/** The pages of the menu by what follows the site in their address. A task, a round and a report bring their own title with their data. */
const TITLES = { "": "overview", tasks: "tasks", changes: "changes", ai: "ai", google: "google", questions: "questions", topics: "topics", competitors: "competitors", traffic: "traffic", facts: "facts", listing: "listing", connect: "connections", guides: "guides", data: "data", cost: "cost", settings: "settings" } as const;

/** The key of the title of a page of the menu; undefined for any other address. */
export function menuTitle(path: string) {
  const [, , , segment = "", ...more] = path.split("/");
  return (more.length === 0 || segment === "ai" || segment === "google") && Object.hasOwn(TITLES, segment) ? TITLES[segment as keyof typeof TITLES] : undefined;
}

/** The top of the page that was asked for, as it will stand there: the browser knows it before any data comes. */
export function LoadingHeader({ path }: { /** Where the click leads, while the address is still that of the page before. */ path?: string }) {
  const t = useTranslations("site.tabs");
  const here = usePathname();
  const site = use(OpenSite);
  const title = menuTitle(path ?? here);
  return title && <PageHeader title={t(title)} description={site && <span className="[overflow-wrap:anywhere]">{site}</span>} />;
}
