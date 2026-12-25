import type { getTranslations } from "next-intl/server";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import type { FlowRow } from "@/platform/runs/flow";
import { RunAgain } from "./run-again";

/** The one step out of a state that needs a person. What only an admin can repair says so to everybody else. */
export function rowAction(row: FlowRow, { t, siteId, admin }: { t: Awaited<ReturnType<typeof getTranslations<never>>>; siteId: string; admin: boolean }) {
  if (row.state !== "attention") return null;
  const paused = row.kind === "step" && row.paused;
  if (row.kind === "worker" || paused) return admin ? <Link href={paused ? "/settings/tools" : "/settings/instance"} className={buttonVariants({ size: "sm", variant: "secondary" })}>{t(paused ? "runs.seeTools" : "runs.seeInstance")}</Link> : <span>{t("runs.tellAdmin")}</span>;
  if (row.kind === "source" && (row.source === "gsc" || row.source === "ga4")) return <Link href={`/sites/${siteId}/connect`} className={buttonVariants({ size: "sm", variant: "secondary" })}>{t("runs.seeSource")}</Link>;
  // shortcut: other sources have no button here; the feature that connects one brings it.
  return (row.kind === "run" || row.kind === "step") && row.again ? <RunAgain siteId={siteId} runId={row.runId} /> : null;
}
