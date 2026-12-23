import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { AuthLayout } from "@/components/auth-layout";
import { buttonVariants } from "@/components/ui/button";
import { brand } from "@/platform/shell/brand";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("notFound"))("title") };
}

export default async function NotFound() {
  const t = await getTranslations("notFound");
  return (
    <AuthLayout brand={brand} title={t("title")} description={t("description")}>
      <Link href="/" className={buttonVariants({ variant: "secondary" })}>
        {t("home")}
      </Link>
    </AuthLayout>
  );
}
