/** The figures of the Bing part of the traffic tab: each has its entry in lib/metrics.ts. */
export const BING_FIGURES = ["bing_impressions", "bing_clicks", "bing_price_impressions", "bing_crawled", "bing_known"] as const;
export type BingFigure = (typeof BING_FIGURES)[number];
