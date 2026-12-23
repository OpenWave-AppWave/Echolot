import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { toolsWait } from "@/features/accounts";
import { SitesList } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";

export default async function HomePage() {
  const { user } = await requireMember();
  if (user.role === "admin" && (await withoutQueryValues(toolsWait()))) redirect("/connect");
  const t = await getTranslations("nav");
  return (
    <>
      <PageHeader title={t("home")} />
      <SitesList />
    </>
  );
}
