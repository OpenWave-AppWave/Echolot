import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import { InstanceFrame } from "../instance-frame";

export default async function SiteNotFound() {
  const t = await getTranslations("site.gone");
  return (
    <InstanceFrame>
      <PageHeader title={t("title")} />
      <EmptyState title={t("what")} description={t("description")} action={<Link href="/sites" className={buttonVariants({ variant: "secondary" })}>{t("home")}</Link>} />
    </InstanceFrame>
  );
}
