import type { Bottleneck } from "../score";
import type { T } from "./guide-text";

/**
 * `phase`: what is under way; null once it ended. `running`: assistants are asked. `reading`: a model reads the answers.
 * `stopped`: it reached the cost limit. `waits`: a tool waits for a person. `isPart`: some of the answers are not read.
 */
export type Conclusion = { phase: "running" | "reading" | "stopped" | "waits" | null; buying: { state: "known"; hits: number; of: number; isPart: boolean } | { state: "few" | "unread" }; stops: Bottleneck; /** A stage that was judged and lacks points, named when others stayed unjudged. */ sure?: number };

/** What stands above the figures: how often the firm is recommended, and what holds it back. What is under way has no figures yet. */
export function conclusionText({ phase, buying, stops, sure }: Conclusion, t: T): string {
  if (phase) return t(`score.conclusion.${phase}`);
  const said = buying.state !== "known" ? t(`score.conclusion.${buying.state}`) : t(`score.conclusion.${buying.isPart ? "partly" : buying.hits ? "recommended" : "never"}`, { hits: buying.hits, of: buying.of });
  const held = stops.state === "unknown" && sure ? t("score.conclusion.sure", { name: t(`score.conclusion.name.${sure}`) })
    : stops.state !== "known" ? t(`score.conclusion.${stops.state === "none" ? "free" : "unknown"}`)
    : t(`score.conclusion.${stops.isUnseen ? "unseen" : stops.isWeakest ? "weakest" : "stops"}`, { name: t(`score.conclusion.name.${stops.stage}`) });
  return t("score.conclusion.both", { said, held });
}
