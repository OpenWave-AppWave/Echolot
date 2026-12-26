"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { AccountMenu } from "@/components/account-menu";
import { AppShell } from "@/components/app-shell";
import { ThemeToggle } from "@/components/theme-toggle";
import { useToast } from "@/components/toast";
import { GLYPHS, LogoMark } from "@/components/wave-mark";
import { authClient } from "@/platform/auth/auth-client";
import { brand } from "./brand";
import { countOf, type Counts, type Menu, type MenuItem, NAV_ICONS, SIDEBAR_COLLAPSED, SIDEBAR_COOKIE } from "./nav";
import { OpenSite } from "./open-site";
import { signOut } from "./sign-out";
import { SiteSwitcher } from "./site-switcher";

// Server Components cannot rewrite cookies; one request per page load lets better-auth renew the 7-day session cookie.
let renewed = false;
// The frame is mounted anew between a site and the instance: the choice made in this tab goes with it.
let rail: boolean | undefined;

/** Navigation, account menu and theme inside the design system's AppShell. */
export function FrameShell({ collapsed, user, nav, footer, site, counts, children }: Menu & { collapsed: boolean; user: { name: string; email: string }; children: ReactNode }) {
  const t = useTranslations("nav");
  const router = useRouter();
  const toast = useToast();
  useEffect(() => {
    if (renewed) return;
    renewed = true;
    void authClient.getSession();
  }, []);

  const [known, setKnown] = useState<Counts>();
  // Until the new ones arrive, the last ones stay.
  useEffect(() => {
    let isLatest = true;
    void counts?.then((next) => isLatest && setKnown(next));
    return () => {
      isLatest = false;
    };
  }, [counts]);

  const items = (links: MenuItem[]) => links.map(({ icon, counted, ...link }) => ({ ...link, icon: NAV_ICONS[icon], ...countOf(counted, known, t) }));
  const unknown = known ? nav.flatMap((group) => group.items).filter(({ counted }) => counted && known[counted] === undefined).map(({ label }) => label) : [];
  const note = unknown.length > 0 && t("unknown", { items: unknown.join(", ") });
  const leave = async () => {
    if (!(await signOut())) return toast({ variant: "error", title: t("signOutFailed") });
    router.replace("/sign-in");
    router.refresh();
  };
  const account = (variant: "bar" | "block", inRail = false) => <AccountMenu name={user.name} email={user.email} accountHref="/settings" onSignOut={leave} variant={variant} collapsed={inRail} />;

  return (
    <AppShell
      brand={brand}
      brandCompact={<LogoMark glyph={GLYPHS.echolot} />}
      nav={nav.map((group) => ({ ...group, items: items(group.items) }))}
      navFooter={footer && [{ items: items(footer) }]}
      sidebarTop={site && <SiteSwitcher site={site} />}
      sidebarTopCompact={site && <SiteSwitcher site={site} compact />}
      sidebarFooter={
        <>
          {note && <p className="px-2.5 text-xs text-text-secondary">{note}</p>}
          <div className="flex items-center gap-1">
            {account("block")}
            <ThemeToggle side="top" align="start" />
          </div>
        </>
      }
      sidebarFooterCompact={
        <div className="grid justify-items-center gap-1">
          {note && <p className="sr-only">{note}</p>}
          {account("block", true)}
          <ThemeToggle side="right" align="end" />
        </div>
      }
      topBarEnd={
        <div className="flex items-center gap-1">
          {site && <SiteSwitcher site={site} compact />}
          <ThemeToggle />
          {account("bar")}
        </div>
      }
      collapsible
      defaultCollapsed={rail ?? collapsed}
      onCollapsedChange={(next) => {
        rail = next;
        document.cookie = `${SIDEBAR_COOKIE}=${next ? SIDEBAR_COLLAPSED : "expanded"}; path=/; max-age=31536000; samesite=lax`;
      }}
    >
      <OpenSite value={site?.name}>{children}</OpenSite>
    </AppShell>
  );
}
