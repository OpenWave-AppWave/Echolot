import type { Metadata } from "next";
import type { ReactNode } from "react";
import { SiteFrame, siteName } from "@/features/sites";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: await siteName((await params).id) };
}

export default async function SiteLayout({ params, children }: Props & { children: ReactNode }) {
  return <SiteFrame id={(await params).id}>{children}</SiteFrame>;
}
