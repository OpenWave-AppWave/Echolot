import type { getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";
import { buttonVariants } from "@/components/ui/button";
import type { RunKind } from "@/platform/db/schema";
import type { FlowRow } from "@/platform/runs/flow";
import { AT_LIMIT } from "@/platform/runs/steps";
import { RunAgain } from "./run-again";

/** What a run will cost before it starts, in words; null when it reads no answers. Another feature knows it. */
export type EstimateOf = (of: { siteId: string; kind: RunKind; again: string }) => ReactNode;

/** The one step out of a state that needs a person. What only an admin can repair says so to everybody else. */
export function rowAction(row: FlowRow, { t, siteId, admin, estimate }: { t: Awaited<ReturnType<typeof getTranslations<never>>>; siteId: string; admin: boolean; estimate: EstimateOf }) {
  if (row.state !== "attention") return null;
  // Everybody may see what is read and what it cost; the button there is for an admin.
  if (row.kind === "step" && row.paused && row.code === AT_LIMIT) return <Link href={`/sites/${siteId}/cost`} className={buttonVariants({ size: "sm", variant: "secondary" })}>{t("runs.seeCost")}</Link>;
  const paused = row.kind === "step" && row.paused;
  if (row.kind === "worker" || paused) return admin ? <Link href={paused ? "/settings/tools" : "/settings/instance"} className={buttonVariants({ size: "sm", variant: "secondary" })}>{t(paused ? "runs.seeTools" : "runs.seeInstance")}</Link> : <span>{t("runs.tellAdmin")}</span>;
  if (row.kind === "source" && (row.source === "gsc" || row.source === "ga4" || row.source === "logs")) return <Link href={`/sites/${siteId}/connect${row.source === "logs" ? "?others=open#logs" : ""}`} className={buttonVariants({ size: "sm", variant: "secondary" })}>{t("runs.seeSource")}</Link>;
  // shortcut: other sources have no button here; the feature that connects one brings it.
  return (row.kind === "run" || row.kind === "step") && row.again ? <RunAgain siteId={siteId} runId={row.runId} estimate={estimate({ siteId, kind: row.runKind, again: row.runId })} /> : null;
}
