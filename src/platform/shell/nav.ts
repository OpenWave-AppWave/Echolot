import { MapPin, Bell, BookOpen, Bot, Coins, Globe, LayoutDashboard, LayoutList, Lightbulb, ListChecks, MessageCircleQuestion, MessageSquareQuote, Plug, Search, Settings, SlidersHorizontal, SquareCheckBig, Users, Waypoints } from "lucide-react";
import type { NavItem } from "@/components/app-shell";
import type { SourceKind } from "@/platform/db/schema";

/** By name: a menu made on the server cannot hand a component to the browser. */
export const NAV_ICONS = { competitors: Users, listing: MapPin, topics: Lightbulb, sites: LayoutList, site: Globe, settings: SlidersHorizontal, overview: LayoutDashboard, tasks: SquareCheckBig, changes: Bell, ai: MessageSquareQuote, google: Search, questions: MessageCircleQuestion, traffic: Bot, facts: ListChecks, connections: Plug, guides: BookOpen, data: Waypoints, cost: Coins, siteSettings: Settings };
/** The sources a person connects for a site. */
export const CONNECTIONS = ["gsc", "ga4", "bing", "logs"] as const satisfies SourceKind[];
/** What is to be done now and what is to be looked at; what else waits is counted on its own page. Undefined: nobody knows, which is not zero. */
export type Counts = { tasks: number | undefined; changes: number | undefined };
export type MenuItem = Pick<NavItem, "href" | "label" | "exact" | "also" | "countTone"> & { icon: keyof typeof NAV_ICONS; counted?: keyof Counts };
export type Menu = {
  nav: { label?: string; items: MenuItem[] }[];
  footer?: MenuItem[];
  /** Inside a site: which one, and the others it can be changed for. */
  site?: { id: string; name: string; all: { id: string; name: string }[] };
  /** Comes after the frame, so that no page waits for it. */
  counts?: Promise<Counts>;
  setup?: Setup;
};
/** How far connecting Google is. Null: not all of it, and nothing is wrong. */
export type DataStep = "done" | "attention" | "skipped" | null;
/** Before point zero the steps of setting up, without an `id` those of a site that is not added yet; while it runs only that the tasks come after it. */
export type Setup = { id?: string; isConfirmed: boolean; data: DataStep; hasQuestions: boolean } | "audit";
/** What of a site decides which pages have something to show. `ready`: point zero came to an end or waits for a person. */
export type SiteState = { stage: "setup" | "audit" | "ready"; isConfirmed: boolean; isMeasured: boolean; /** Customers look for the firm in its city, so its listing matters. */ servesPlace?: boolean };

/** Every site, and the settings of the app at the bottom. */
export const instanceNav = (sites: { id: string; name: string }[], labels: { allSites: string; settings: string }): Menu => ({
  nav: [{ items: [{ href: "/sites", label: labels.allSites, icon: "sites" }, ...sites.map(({ id, name }): MenuItem => ({ href: `/sites/${id}`, label: name, icon: "site" }))] }],
  footer: [{ href: "/settings", label: labels.settings, icon: "settings", also: ["/connect"] }],
});

type Label = `site.tabs.${"overview" | "tasks" | "changes" | "ai" | "google" | "questions" | "topics" | "competitors" | "traffic" | "facts" | "listing" | "connections" | "guides" | "data" | "cost" | "settings"}` | `nav.groups.${"evidence" | "firm" | "app"}`;

/** The pages of a site that have something to show, all of them when nobody knows. The page that is open, or the one it lies under, is the current item. */
export function siteNav(id: string, t: (label: Label) => string, { stage, isConfirmed, isMeasured, servesPlace = false }: SiteState = { stage: "ready", isConfirmed: true, isMeasured: true, servesPlace: true }): Menu["nav"] {
  const root = `/sites/${id}`;
  const only = (isShown: boolean, item: MenuItem) => (isShown ? [item] : []);
  const isSetUp = stage !== "setup";
  const groups: Menu["nav"] = [
    {
      items: [
        // A report and a round are reached from the overview.
        { href: root, label: t("site.tabs.overview"), icon: "overview", exact: true, also: [`${root}/runs`, `${root}/round`] },
        ...only(stage === "ready", { href: `${root}/tasks`, label: t("site.tabs.tasks"), icon: "tasks", counted: "tasks" }),
        // The website is watched from point zero on.
        ...only(stage === "ready", { href: `${root}/changes`, label: t("site.tabs.changes"), icon: "changes", counted: "changes", countTone: "attention" }),
      ],
    },
    {
      label: t("nav.groups.evidence"),
      items: [
        ...only(isMeasured, { href: `${root}/ai`, label: t("site.tabs.ai"), icon: "ai" }),
        ...only(isConfirmed, { href: `${root}/google`, label: t("site.tabs.google"), icon: "google" }),
        // Until then the questions and the connections are steps of setting up.
        ...only(isSetUp, { href: `${root}/questions`, label: t("site.tabs.questions"), icon: "questions" }),
        ...only(stage === "ready", { href: `${root}/topics`, label: t("site.tabs.topics"), icon: "topics" }),
        ...only(stage === "ready", { href: `${root}/competitors`, label: t("site.tabs.competitors"), icon: "competitors" }),
        ...only(isConfirmed, { href: `${root}/traffic`, label: t("site.tabs.traffic"), icon: "traffic" }),
      ],
    },
    {
      label: t("nav.groups.firm"),
      items: [
        ...only(isConfirmed, { href: `${root}/facts`, label: t("site.tabs.facts"), icon: "facts" }),
        ...only(isConfirmed && servesPlace, { href: `${root}/listing`, label: t("site.tabs.listing"), icon: "listing" }),
        ...only(isSetUp, { href: `${root}/connect`, label: t("site.tabs.connections"), icon: "connections" }),
      ],
    },
    {
      label: t("nav.groups.app"),
      items: [
        { href: `${root}/guides`, label: t("site.tabs.guides"), icon: "guides" },
        { href: `${root}/data`, label: t("site.tabs.data"), icon: "data" },
        { href: `${root}/cost`, label: t("site.tabs.cost"), icon: "cost" },
        { href: `${root}/settings`, label: t("site.tabs.settings"), icon: "siteSettings", also: isSetUp ? [`${root}/profile`] : undefined },
      ],
    },
  ];
  return groups.filter(({ items }) => items.length > 0);
}

/** What an item says of its count: nothing at zero or before the counts came, and in words that nobody knows. */
export function countOf(counted: keyof Counts | undefined, known: Counts | undefined, t: (key: `counts.${keyof Counts}` | "countUnknown", values?: { count: number }) => string): Pick<NavItem, "count" | "countLabel"> {
  if (!counted || !known) return {};
  const count = known[counted];
  if (count === undefined) return { countLabel: t("countUnknown") };
  return count > 0 ? { count, countLabel: t(`counts.${counted}`, { count }) } : {};
}

/** The items whose count nobody knows, for the line that says so. */
export const unknownIn = (nav: Menu["nav"], known: Counts | undefined) => (known ? nav.flatMap(({ items }) => items).filter(({ counted }) => counted && known[counted] === undefined).map(({ label }) => label) : []);

// Read by the server so the first render has the chosen sidebar width.
export const SIDEBAR_COOKIE = "sidebar";
export const SIDEBAR_COLLAPSED = "collapsed";
