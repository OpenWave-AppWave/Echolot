import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { wrongStatements } from "@/features/answers/server";
import { bankOf } from "@/features/questions/server";
import { BeforePointZero } from "@/features/google";
import { Report } from "@/features/score-report";
import { PositionsBefore } from "@/features/search";
import { contradictions, openDisagreements, registerOf } from "@/features/sites/server";
import { requireMember } from "@/platform/auth/session";
import { nextOf } from "../../next";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("report"))("title") };
}

export default async function ReportPage({ params }: { params: Promise<{ id: string; runId: string }> }) {
  await requireMember();
  const { id, runId } = await params;
  // A correction by a member is counted in before the report is read.
  await nextOf(id);
  return <Report before={(at) => <><PositionsBefore siteId={id} at={at} /><BeforePointZero siteId={id} at={at} /></>} siteId={id} runId={runId} topicsOf={bankOf} joined={{ wrongStatements, openDisagreements, registerOf, contradictions }} />;
}
