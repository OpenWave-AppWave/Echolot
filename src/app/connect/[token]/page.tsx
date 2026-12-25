import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { BingByLink } from "@/features/bing";
import { OwnerPage } from "@/features/google";

// The token is in the URL; never leak it to other sites through the Referer header.
export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("ownerLink"))("pageTitle"), referrer: "no-referrer" };
}

/** Public: the link is what lets somebody in here, and only to this page. */
export default async function OwnerConnectPage({ params, searchParams }: PageProps<"/connect/[token]">) {
  const [{ token }, { google }] = await Promise.all([params, searchParams]);
  return <OwnerPage token={token} bing={(isNext) => <BingByLink token={token} isNext={isNext} />} outcome={google === "denied" || google === "failed" ? google : undefined} />;
}
