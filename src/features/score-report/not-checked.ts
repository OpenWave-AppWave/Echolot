import type { Platform } from "@/platform/db/answer-kinds";
import { PANEL_SETTINGS, type PanelSetting, type SourceKind } from "@/platform/db/schema";
import type { Stage, StagePoints } from "./rubric";

/** What a client is asked to open: each shows something nobody can see from outside. */
export const ACCESSES = ["search_console", "bing_webmaster_tools", "ga4", "listing_panel", "server_logs", "cdn_panel", "cms", "fact_sheet"] as const;

const OPENS: Partial<Record<SourceKind, (typeof ACCESSES)[number]>> = { gsc: "search_console", bing: "bing_webmaster_tools", ga4: "ga4" };

/** One platform as the run asked it. `plan` null: the run never decided how to ask, whatever the cause. */
type Asked = { platform: Platform; plan: { state: string; reason: string | null } | null; asked: number; missing: unknown[] };
export type Gap = { platform: Platform } & ({ kind: "not_asked"; reason: string } | { kind: "not_reached" } | { kind: "missing" | "unread"; count: number; of: number });

/**
 * What a run did not check. `scored`: its stages and the checks that nobody could look at; null when nothing was scored.
 * `connected`: what the site already gives; a skipped source is still asked for. A connected one is no longer asked for, but
 * `unread` says nothing of it was looked at. `read`: those whose stored data reach the day before the run; they were read apart from it and change no score, which is said.
 * Bing is judged by stage 1, so a check says what is missing. `bing`: why it does; `later`: it was connected after the run, and is a new source for the next one.
 * `confirmed`: the settings of panels a person looked at; no API shows any of them.
 */
export function notCheckedOf({ scored, platforms, answers, connected = [], read = [], confirmed = [] }: { confirmed?: { setting: PanelSetting; at: Date }[]; connected?: SourceKind[]; read?: SourceKind[]; scored: { stages: StagePoints[]; notChecked: string[]; bing?: boolean } | null; platforms: Asked[]; answers: { platform: Platform; outcome: { standing: string } }[] }) {
  const gaps = platforms.flatMap(({ platform, plan, asked, missing }): Gap[] => {
    if (!plan) return [{ platform, kind: "not_reached" }];
    if (plan.state === "not_asked") return [{ platform, kind: "not_asked", reason: plan.reason! }];
    const here = answers.filter((one) => one.platform === platform);
    const unread = here.filter(({ outcome }) => outcome.standing === "unread").length;
    return [...(missing.length ? [{ platform, kind: "missing" as const, count: missing.length, of: asked }] : []), ...(unread ? [{ platform, kind: "unread" as const, count: unread, of: here.length }] : [])];
  });
  const stages: Stage[] = scored?.stages.flatMap(({ stage, points }) => (points === null ? [stage] : [])) ?? [];
  const isConnected = (access: (typeof ACCESSES)[number]) => connected.some((kind) => OPENS[kind] === access);
  const isRead = (access: (typeof ACCESSES)[number]) => read.some((kind) => OPENS[kind] === access);
  return { isScored: !!scored, stages, gaps, checks: scored?.notChecked ?? [], bing: !connected.includes("bing") || !scored?.notChecked.includes("bing_current") ? null : scored.bing ? ("untold" as const) : ("later" as const), accesses: ACCESSES.filter((access) => !isConnected(access)), unread: ACCESSES.filter((access) => access !== "bing_webmaster_tools" && isConnected(access) && !isRead(access)), apart: ACCESSES.filter(isRead), panels: PANEL_SETTINGS.filter((setting) => !confirmed.some((one) => one.setting === setting)), byHand: confirmed };
}
