// The figures of the bots on the traffic page: each has its entry in lib/metrics.ts, and opens there.

/** Of seven days, next to the seven before. */
export const WEEK_FIGURES = ["bot_live_visits", "bot_search_visits", "bot_training_visits", "bot_errors", "bot_redirects", "bot_hung_up", "bot_unconfirmed", "bot_spoofed"] as const;
/** Of 28 days. */
export const OTHER_FIGURES = ["bot_robots", "bot_llms", "bot_markdown", "bot_cached"] as const;
export const BOT_FIGURES = [...WEEK_FIGURES, ...OTHER_FIGURES, "bot_pages", "bot_requests"] as const;
export type BotFigure = (typeof BOT_FIGURES)[number];
