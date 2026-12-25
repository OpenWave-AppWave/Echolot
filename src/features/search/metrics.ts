/** The figures of the Google tab: each has its entry in lib/metrics.ts. */
export const POSITION_FIGURES = ["phrases_read", "phrase_position"] as const;
export type PositionFigure = (typeof POSITION_FIGURES)[number];
