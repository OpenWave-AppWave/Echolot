import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { siteNames } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { Frame } from "@/platform/shell/frame";
import { instanceNav } from "@/platform/shell/nav";

/** The frame with every site and the settings of the app. */
export async function InstanceFrame({ children }: { children: ReactNode }) {
  const { user } = await requireMember();
  const [sites, t] = await Promise.all([withoutQueryValues(siteNames()), getTranslations("nav")]);
  return <Frame user={user} {...instanceNav(sites, { allSites: t("allSites"), settings: t("settings") })}>{children}</Frame>;
}
