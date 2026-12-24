/** The kinds of facts about a firm. Without the database, so that a form can list them. */
export const FACT_TYPES = ["name", "person", "address", "phone", "email", "hours", "service", "price", "timeline", "number", "differentiator", "not_done", "client", "education", "event"] as const;
export type FactType = (typeof FACT_TYPES)[number];
