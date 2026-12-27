/** The figures of the traffic page and of the report's "before": each has its entry in lib/metrics.ts. */
export const TRAFFIC_FIGURES = ["google_impressions", "google_clicks", "google_ai_impressions", "price_impressions", "brand_impressions", "ai_sessions", "sessions", "direct_sessions", "enquiries", "enquiries_named", "pages_indexed"] as const;
export type TrafficFigure = (typeof TRAFFIC_FIGURES)[number];

const ANALYTICS: readonly TrafficFigure[] = ["ai_sessions", "sessions", "direct_sessions", "enquiries"];
/** The part of the traffic page a figure belongs to. */
export const partOfFigure = (figure: TrafficFigure) => (figure === "enquiries_named" ? "enquiries" : ANALYTICS.includes(figure) ? "analytics" : "google");
