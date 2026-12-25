/** The figures of the Google tab: each has its entry in lib/metrics.ts. */
export const POSITION_FIGURES = ["phrases_first_ten", "phrases_read", "phrase_position", "phrase_impressions", "phrase_clicks"] as const;
export type PositionFigure = (typeof POSITION_FIGURES)[number];
