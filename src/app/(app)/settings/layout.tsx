import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { PageHeader } from "@/components/page-header";
import { SectionTabs } from "@/components/section-tabs";
import { requireMember } from "@/platform/auth/session";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("settings"))("title") };
}

export default async function SettingsLayout({ children }: { children: ReactNode }) {
  const [{ user }, t] = await Promise.all([requireMember(), getTranslations("settings")]);
  const tabs = [
    { href: "/settings", label: t("tabs.account") },
    { href: "/settings/team", label: t("tabs.team") },
    { href: "/settings/tools", label: t("tabs.tools") },
    ...(user.role === "admin" ? [{ href: "/settings/instance", label: t("tabs.instance") }] : []),
  ];
  return (
    <div className="grid w-full max-w-work min-w-0 gap-6">
      <PageHeader title={t("title")} />
      <SectionTabs label={t("tabs.label")} tabs={tabs} />
      {children}
    </div>
  );
}
