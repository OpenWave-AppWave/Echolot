/** The figures of the bots on the traffic tab: each has its entry in lib/metrics.ts. */
export const BOT_FIGURES = ["bot_live_visits", "bot_search_visits", "bot_training_visits", "bot_errors", "bot_unconfirmed", "bot_spoofed"] as const;
export type BotFigure = (typeof BOT_FIGURES)[number];
