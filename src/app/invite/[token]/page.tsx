import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { AuthLayout } from "@/components/auth-layout";
import { buttonVariants } from "@/components/ui/button";
import { AcceptInviteForm, findOpenInvite } from "@/features/accounts";
import { getSession } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { brand } from "@/platform/shell/brand";
import { SignOutButton } from "@/platform/shell/sign-out";

// The token is in the URL; never leak it to other sites through the Referer header.
export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("invite"))("title"), referrer: "no-referrer" };
}

export default async function InvitePage({ params }: PageProps<"/invite/[token]">) {
  const { token } = await params;
  const [invite, session, t] = await Promise.all([token.length <= 100 ? withoutQueryValues(findOpenInvite(token)) : null, getSession(), getTranslations("invite")]);
  if (!invite) {
    return (
      <AuthLayout brand={brand} title={t("invalidTitle")} description={t("invalidBody")}>
        <Link href="/sign-in" className={buttonVariants({ variant: "secondary" })}>
          {t("toSignIn")}
        </Link>
      </AuthLayout>
    );
  }
  if (session) {
    return (
      <AuthLayout brand={brand} title={t("signedInTitle", { email: session.user.email })} description={t("signedInBody")}>
        <SignOutButton />
      </AuthLayout>
    );
  }
  return (
    <AuthLayout brand={brand} title={t("title")} description={t("subtitle", { email: invite.email })}>
      <AcceptInviteForm token={token} email={invite.email} />
    </AuthLayout>
  );
}
