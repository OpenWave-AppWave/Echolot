import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { toolsWait } from "@/features/accounts";
import { AddSite, anySite, SitesList } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";

export default async function HomePage() {
  const { user } = await requireMember();
  if (user.role === "admin" && (await withoutQueryValues(toolsWait()))) redirect("/connect");
  const [t, add, hasSites] = await Promise.all([getTranslations("nav"), getTranslations("addSite"), withoutQueryValues(anySite())]);
  return (
    <>
      <PageHeader title={t("home")} actions={hasSites && <AddSite label={add("title")} />} />
      <SitesList />
    </>
  );
}
