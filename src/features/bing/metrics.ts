/** The figures of the Bing part of the traffic page: each has its entry in lib/metrics.ts. */
export const BING_FIGURES = ["bing_impressions", "bing_clicks", "bing_price_impressions", "bing_crawled", "bing_known"] as const;
/** Those of the files a member imports. */
export const COPILOT_FIGURES = ["copilot_citations", "copilot_cited_pages"] as const;
export type CopilotFigure = (typeof COPILOT_FIGURES)[number];
export type BingFigure = (typeof BING_FIGURES)[number];
