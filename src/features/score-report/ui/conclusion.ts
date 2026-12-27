import type { StagePoints } from "../rubric";
import { type Bottleneck, bottleneckOf } from "../score";
import type { T } from "./guide-text";

/**
 * `phase`: what is under way; null once it ended. `running`: assistants are asked. `repeating`: they are asked again, beside the numbers of last time. `reading`: a model reads the answers.
 * `stopped`: it reached the cost limit. `waits`: a tool waits for a person. `isPart`: some of the answers are not read.
 */
export type Conclusion = { phase: "running" | "repeating" | "reading" | "stopped" | "waits" | null; buying: { state: "known"; hits: number; of: number; isPart: boolean } | { state: "few" | "unread" }; stops: Bottleneck; /** A stage that was judged and lacks points, named when others stayed unjudged. */ sure?: number };

type Held = Pick<Conclusion, "stops" | "sure">;

/** How often the firm is recommended; while something is under way only that. */
export function saidText({ phase, buying }: Pick<Conclusion, "phase" | "buying">, t: T): string {
  if (phase) return t(`score.conclusion.${phase}`);
  return buying.state !== "known" ? t(`score.conclusion.${buying.state}`) : t(`score.conclusion.${buying.isPart ? "partly" : buying.hits ? "recommended" : "never"}`, { hits: buying.hits, of: buying.of });
}

/** What holds the firm back, as its stages say. */
export function heldText({ stops, sure }: Held, t: T): string {
  if (stops.state === "unknown" && sure) return t("score.conclusion.sure", { name: t(`score.conclusion.name.${sure}`) });
  if (stops.state !== "known") return t(`score.conclusion.${stops.state === "none" ? "free" : "unknown"}`);
  return t(`score.conclusion.${stops.isUnseen ? "unseen" : stops.isWeakest ? "weakest" : "stops"}`, { name: t(`score.conclusion.name.${stops.stage}`) });
}
export const heldOf = (stages: StagePoints[]): Held => ({ stops: bottleneckOf(stages), sure: stages.find(({ points }) => points !== null && points < 3)?.stage });

/** Both in one text, for a report. */
export const conclusionText = (conclusion: Conclusion, t: T): string => (conclusion.phase ? saidText(conclusion, t) : t("score.conclusion.both", { said: saidText(conclusion, t), held: heldText(conclusion, t) }));
