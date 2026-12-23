import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { AuthLayout } from "@/components/auth-layout";
import { NewPasswordForm } from "@/features/accounts";
import { requireMemberChoosingPassword } from "@/platform/auth/session";
import { brand } from "@/platform/shell/brand";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("newPassword"))("title") };
}

export default async function NewPasswordPage() {
  const { user } = await requireMemberChoosingPassword();
  if (!user.mustChangePassword) redirect("/");
  const t = await getTranslations("newPassword");
  return (
    <AuthLayout brand={brand} title={t("title")} description={t("body")}>
      <NewPasswordForm />
    </AuthLayout>
  );
}
