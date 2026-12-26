import type { Metadata } from "next";
import { wrongStatements } from "@/features/answers/server";
import { bankOf } from "@/features/questions/server";
import { BeforePointZero } from "@/features/google";
import { Report, reportTitle } from "@/features/score-report";
import { PositionsBefore } from "@/features/search";
import { contradictions, openDisagreements, registerOf } from "@/features/sites/server";
import { requireMember } from "@/platform/auth/session";
import { Header } from "../../header";
import { nextOf } from "../../next";

type Props = { params: Promise<{ id: string; runId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  await requireMember();
  const { id, runId } = await params;
  return { title: await reportTitle(id, runId) };
}

export default async function ReportPage({ params }: Props) {
  await requireMember();
  const { id, runId } = await params;
  // A correction by a member is counted in before the report is read.
  await nextOf(id);
  return <><Header id={id} /><Report before={(at) => <><PositionsBefore siteId={id} at={at} /><BeforePointZero siteId={id} at={at} /></>} siteId={id} runId={runId} topicsOf={bankOf} joined={{ wrongStatements, openDisagreements, registerOf, contradictions }} /></>;
}
