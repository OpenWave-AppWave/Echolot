"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { useParams } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";

/** The site is there, what was asked of it is not. In the browser: only there does this file know the address. */
export default function ViewNotFound() {
  const t = useTranslations("site.noView");
  const { id } = useParams<{ id: string }>();
  return <PageHeader title={t("title")} description={t("description")} actions={<Link href={`/sites/${id}`} className={buttonVariants({ variant: "secondary" })}>{t("toOverview")}</Link>} />;
}
