import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { SiteHeader } from "@/features/sites";
import { estimateFor } from "./estimate";

type Title = `site.tabs.${"overview" | "tasks" | "changes" | "questions" | "topics" | "competitors" | "answers" | "ai" | "google" | "traffic" | "facts" | "listing" | "connections" | "guides" | "data" | "cost" | "settings"}` | "map.tab.articles" | "articles.one" | "positions.tab.links" | "setup.firm" | "site.noView.title";

/** The title of a page of a site in the browser; the layout adds the site. */
export const titled = (title: Title) => async (): Promise<Metadata> => ({ title: (await getTranslations())(title) });

/** The top of a page of a site. The task and the report leave the title out: they have their own. */
export async function Header({ id, title, actions }: { id: string; title?: Title; actions?: ReactNode }) {
  const t = await getTranslations();
  return <SiteHeader id={id} title={title && t(title)} actions={actions} estimate={estimateFor} />;
}
