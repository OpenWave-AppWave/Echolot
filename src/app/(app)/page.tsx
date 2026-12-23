import { getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { requireMember } from "@/platform/auth/session";

export default async function HomePage() {
  await requireMember();
  const t = await getTranslations();
  return (
    <>
      <PageHeader title={t("nav.home")} />
      <EmptyState title={t("home.title")} description={t("home.description")} />
    </>
  );
}
