import { Bot, Coins, Globe, LayoutDashboard, LayoutList, ListChecks, MessageCircleQuestion, MessageSquareQuote, Plug, Search, Settings, SlidersHorizontal, SquareCheckBig, Waypoints } from "lucide-react";
import type { NavItem } from "@/components/app-shell";
import type { SourceKind } from "@/platform/db/schema";

/** By name: a menu made on the server cannot hand a component to the browser. */
export const NAV_ICONS = { sites: LayoutList, site: Globe, settings: SlidersHorizontal, overview: LayoutDashboard, tasks: SquareCheckBig, ai: MessageSquareQuote, google: Search, questions: MessageCircleQuestion, traffic: Bot, facts: ListChecks, connections: Plug, data: Waypoints, cost: Coins, siteSettings: Settings };
/** The sources a person connects for a site. */
export const CONNECTIONS = ["gsc", "ga4", "bing", "logs"] as const satisfies SourceKind[];
/** How much waits under an item. Undefined: nobody knows, which is not zero. */
export type Counts = { tasks: number | undefined; traffic: number | undefined; facts: number | undefined; connections: number | undefined };
export type MenuItem = Pick<NavItem, "href" | "label" | "exact" | "also" | "countTone"> & { icon: keyof typeof NAV_ICONS; counted?: keyof Counts };
export type Menu = {
  nav: { label?: string; items: MenuItem[] }[];
  footer?: MenuItem[];
  /** Inside a site: which one, and the others it can be changed for. */
  site?: { id: string; name: string; all: { id: string; name: string }[] };
  /** Comes after the frame, so that no page waits for it. */
  counts?: Promise<Counts>;
};

/** Every site, and the settings of the app at the bottom. */
export const instanceNav = (sites: { id: string; name: string }[], labels: { allSites: string; settings: string }): Menu => ({
  nav: [{ items: [{ href: "/sites", label: labels.allSites, icon: "sites" }, ...sites.map(({ id, name }): MenuItem => ({ href: `/sites/${id}`, label: name, icon: "site" }))] }],
  footer: [{ href: "/settings", label: labels.settings, icon: "settings", also: ["/connect"] }],
});

type Label = `site.tabs.${"overview" | "tasks" | "ai" | "google" | "questions" | "traffic" | "facts" | "connections" | "data" | "cost" | "settings"}` | `nav.groups.${"evidence" | "firm" | "app"}`;

/** Every page of a site. The page that is open, or the one it lies under, is the current item. */
export function siteNav(id: string, t: (label: Label) => string): Menu["nav"] {
  const root = `/sites/${id}`;
  return [
    {
      items: [
        // A report is reached from the overview.
        { href: root, label: t("site.tabs.overview"), icon: "overview", exact: true, also: [`${root}/runs`] },
        { href: `${root}/tasks`, label: t("site.tabs.tasks"), icon: "tasks", counted: "tasks" },
      ],
    },
    {
      label: t("nav.groups.evidence"),
      items: [
        { href: `${root}/ai`, label: t("site.tabs.ai"), icon: "ai" },
        { href: `${root}/google`, label: t("site.tabs.google"), icon: "google" },
        { href: `${root}/questions`, label: t("site.tabs.questions"), icon: "questions" },
        { href: `${root}/traffic`, label: t("site.tabs.traffic"), icon: "traffic", counted: "traffic", countTone: "attention" },
      ],
    },
    {
      label: t("nav.groups.firm"),
      items: [
        { href: `${root}/facts`, label: t("site.tabs.facts"), icon: "facts", counted: "facts" },
        { href: `${root}/connect`, label: t("site.tabs.connections"), icon: "connections", counted: "connections" },
      ],
    },
    {
      label: t("nav.groups.app"),
      items: [
        { href: `${root}/data`, label: t("site.tabs.data"), icon: "data" },
        { href: `${root}/cost`, label: t("site.tabs.cost"), icon: "cost" },
        { href: `${root}/settings`, label: t("site.tabs.settings"), icon: "siteSettings" },
      ],
    },
  ];
}

/** What an item says of its count: nothing at zero or before the counts came, and in words that nobody knows. */
export function countOf(counted: keyof Counts | undefined, known: Counts | undefined, t: (key: `counts.${keyof Counts}` | "countUnknown", values?: { count: number; all: number }) => string): Pick<NavItem, "count" | "countLabel"> {
  if (!counted || !known) return {};
  const count = known[counted];
  if (count === undefined) return { countLabel: t("countUnknown") };
  return count > 0 ? { count, countLabel: t(`counts.${counted}`, { count, all: CONNECTIONS.length }) } : {};
}

// Read by the server so the first render has the chosen sidebar width.
export const SIDEBAR_COOKIE = "sidebar";
export const SIDEBAR_COLLAPSED = "collapsed";
