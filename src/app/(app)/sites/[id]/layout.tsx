import type { Metadata } from "next";
import type { ReactNode } from "react";
import { estimateFor } from "@/features/answers";
import { LookOnOpen } from "@/features/site-audit";
import { SiteFrame, siteName } from "@/features/sites";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: await siteName((await params).id) };
}

export default async function SiteLayout({ params, children }: Props & { children: ReactNode }) {
  const { id } = await params;
  return (
    <SiteFrame id={id} estimate={estimateFor}>
      <LookOnOpen siteId={id} />
      {children}
    </SiteFrame>
  );
}
