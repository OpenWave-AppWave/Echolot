import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { AuthLayout } from "@/components/auth-layout";
import { SignInForm } from "@/features/accounts";
import { safeNext } from "@/platform/auth/redirects";
import { getSession } from "@/platform/auth/session";
import { brand } from "@/platform/shell/brand";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("signIn"))("title") };
}

export default async function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  const { next } = await searchParams;
  const target = safeNext(typeof next === "string" ? next : null);
  const [session, t] = await Promise.all([getSession(), getTranslations("signIn")]);
  if (session && !session.user.deactivatedAt) redirect(target);
  return (
    <AuthLayout brand={brand} title={t("title")} description={t("subtitle")}>
      <SignInForm next={target} />
    </AuthLayout>
  );
}
