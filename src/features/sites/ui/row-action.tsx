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
  // shortcut: a source has no button here; the feature that connects it brings the button with it.
  return (row.kind === "run" || row.kind === "step") && row.again ? <RunAgain siteId={siteId} runId={row.runId} /> : null;
}
