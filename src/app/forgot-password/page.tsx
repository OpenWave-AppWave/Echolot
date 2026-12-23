import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthLayout } from "@/components/auth-layout";
import { buttonVariants } from "@/components/ui/button";
import { ForgotForm } from "@/features/accounts";
import { getSession } from "@/platform/auth/session";
import { smtpConfigured } from "@/platform/providers/mail/system-mail";
import { brand } from "@/platform/shell/brand";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("passwordReset"))("title") };
}

export default async function ForgotPasswordPage() {
  const [session, configured, t] = await Promise.all([getSession(), smtpConfigured(), getTranslations("passwordReset")]);
  if (session && !session.user.deactivatedAt) redirect("/settings");
  return (
    <AuthLayout brand={brand} title={t("title")} description={t(configured ? "subtitle" : "notConfigured")}>
      {configured ? (
        <ForgotForm />
      ) : (
        <Link href="/sign-in" className={buttonVariants({ variant: "secondary" })}>
          {t("toSignIn")}
        </Link>
      )}
    </AuthLayout>
  );
}
