import { House, SlidersHorizontal } from "lucide-react";

/** The navigation; settings sit at the bottom. */
export const NAV = [{ href: "/", key: "home", icon: House }] as const;
export const NAV_FOOTER = [{ href: "/settings", key: "settings", icon: SlidersHorizontal }] as const;

// Read by the server so the first render has the chosen sidebar width.
export const SIDEBAR_COOKIE = "sidebar";
export const SIDEBAR_COLLAPSED = "collapsed";
