import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/page-header";
import { SitesList } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";

export default async function HomePage() {
  await requireMember();
  const t = await getTranslations("nav");
  return (
    <>
      <PageHeader title={t("home")} />
      <SitesList />
    </>
  );
}
