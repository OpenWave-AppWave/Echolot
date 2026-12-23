"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect } from "react";
import { AccountMenu } from "@/components/account-menu";
import { AppShell } from "@/components/app-shell";
import { ThemeToggle } from "@/components/theme-toggle";
import { useToast } from "@/components/toast";
import { GLYPHS, LogoMark } from "@/components/wave-mark";
import { authClient } from "@/platform/auth/auth-client";
import { brand } from "./brand";
import { NAV, NAV_FOOTER, SIDEBAR_COLLAPSED, SIDEBAR_COOKIE } from "./nav";
import { signOut } from "./sign-out";

// Server Components cannot rewrite cookies; one request per page load lets better-auth renew the 7-day session cookie.
let renewed = false;

/** Navigation, account menu and theme inside the design system's AppShell. */
export function FrameShell({ collapsed, user, children }: { collapsed: boolean; user: { name: string; email: string }; children: ReactNode }) {
  const t = useTranslations("nav");
  const router = useRouter();
  const toast = useToast();
  useEffect(() => {
    if (renewed) return;
    renewed = true;
    void authClient.getSession();
  }, []);

  const items = (links: typeof NAV | typeof NAV_FOOTER) => [{ items: links.map(({ href, key, icon }) => ({ href, label: t(key), icon, exact: href === "/" })) }];
  const leave = async () => {
    if (!(await signOut())) return toast({ variant: "error", title: t("signOutFailed") });
    router.replace("/sign-in");
    router.refresh();
  };
  const account = (variant: "bar" | "block", rail = false) => <AccountMenu name={user.name} email={user.email} accountHref="/settings" onSignOut={leave} variant={variant} collapsed={rail} />;

  return (
    <AppShell
      brand={brand}
      brandCompact={<LogoMark glyph={GLYPHS.echolot} />}
      nav={items(NAV)}
      navFooter={items(NAV_FOOTER)}
      sidebarFooter={
        <div className="flex items-center gap-1">
          {account("block")}
          <ThemeToggle side="top" align="start" />
        </div>
      }
      sidebarFooterCompact={
        <div className="grid justify-items-center gap-1">
          {account("block", true)}
          <ThemeToggle side="right" align="end" />
        </div>
      }
      topBarEnd={
        <div className="flex items-center gap-1">
          <ThemeToggle />
          {account("bar")}
        </div>
      }
      collapsible
      defaultCollapsed={collapsed}
      onCollapsedChange={(next) => {
        document.cookie = `${SIDEBAR_COOKIE}=${next ? SIDEBAR_COLLAPSED : "expanded"}; path=/; max-age=31536000; samesite=lax`;
      }}
    >
      {children}
    </AppShell>
  );
}
