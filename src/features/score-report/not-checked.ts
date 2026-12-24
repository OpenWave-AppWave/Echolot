import type { Platform } from "@/platform/db/answer-kinds";
import type { Stage, StagePoints } from "./rubric";

/** What a client is asked to open: each shows something nobody can see from outside. */
export const ACCESSES = ["search_console", "bing_webmaster_tools", "ga4", "listing_panel", "server_logs", "cdn_panel", "cms", "fact_sheet"] as const;

/** One platform as the run asked it. `plan` null: the run never decided how to ask, whatever the cause. */
type Asked = { platform: Platform; plan: { state: string; reason: string | null } | null; asked: number; missing: unknown[] };
export type Gap = { platform: Platform } & ({ kind: "not_asked"; reason: string } | { kind: "not_reached" } | { kind: "missing" | "unread"; count: number; of: number });

/**
 * What a run did not check. `scored`: its stages and the checks that nobody could look at; null when nothing was scored.
 * shortcut: every access is asked for, until a feature connects one of them.
 */
export function notCheckedOf({ scored, platforms, answers }: { scored: { stages: StagePoints[]; notChecked: string[] } | null; platforms: Asked[]; answers: { platform: Platform; outcome: { standing: string } }[] }) {
  const gaps = platforms.flatMap(({ platform, plan, asked, missing }): Gap[] => {
    if (!plan) return [{ platform, kind: "not_reached" }];
    if (plan.state === "not_asked") return [{ platform, kind: "not_asked", reason: plan.reason! }];
    const here = answers.filter((one) => one.platform === platform);
    const unread = here.filter(({ outcome }) => outcome.standing === "unread").length;
    return [...(missing.length ? [{ platform, kind: "missing" as const, count: missing.length, of: asked }] : []), ...(unread ? [{ platform, kind: "unread" as const, count: unread, of: here.length }] : [])];
  });
  const stages: Stage[] = scored?.stages.flatMap(({ stage, points }) => (points === null ? [stage] : [])) ?? [];
  return { isScored: !!scored, stages, gaps, checks: scored?.notChecked ?? [], accesses: ACCESSES };
}
