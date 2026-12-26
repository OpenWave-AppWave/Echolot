import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/page-header";
import { ConnectTools } from "@/features/accounts";
import { ModelCheck } from "@/features/answers";
import { requireAdmin } from "@/platform/auth/session";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("tools"))("title") };
}

export default async function ConnectPage() {
  await requireAdmin();
  const t = await getTranslations("tools");
  return (
    <div className="grid w-full max-w-work min-w-0 gap-6">
      <PageHeader title={t("title")} description={t("intro")} />
      <ConnectTools modelCheck={<ModelCheck admin />} />
    </div>
  );
}
