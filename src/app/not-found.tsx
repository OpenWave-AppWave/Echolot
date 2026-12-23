import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { EmptyState } from "@/components/empty-state";
import { buttonVariants } from "@/components/ui/button";

export default async function NotFound() {
  const t = await getTranslations("notFound");
  return (
    <main id="main" className="px-4 py-12 sm:px-8">
      <EmptyState
        title={t("title")}
        description={t("description")}
        action={
          <Link href="/" className={buttonVariants({ variant: "secondary" })}>
            {t("home")}
          </Link>
        }
      />
    </main>
  );
}
