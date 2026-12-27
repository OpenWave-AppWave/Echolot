/** The figures of the Google tab, of the results and of Maps: each has its entry in lib/metrics.ts. */
export const POSITION_FIGURES = ["phrases_first_ten", "phrases_lasting_up", "phrases_lasting_down", "phrases_read", "phrase_position", "phrase_impressions", "phrase_clicks"] as const;
export type PositionFigure = (typeof POSITION_FIGURES)[number];
export const MAPS_FIGURES = ["maps_first_three", "phrases_lasting_up", "phrases_lasting_down", "maps_read", "maps_position"] as const;
export type MapsFigure = (typeof MAPS_FIGURES)[number];
