export type SinceLine = { kind: "needs_you" | "measurement" | "change"; count: number; at: Date; href: string };
export type SinceVisit = { /** Null: the first visit. */ since: Date | null; lines: SinceLine[] };

/** What is new on a site since a member last opened it. */
export const sinceOf: (siteId: string, userId: string, now?: Date) => Promise<SinceVisit> = async () => ({ since: null, lines: [] });

/** Stores that a member opened the site. */
export const markVisit: (siteId: string, userId: string, now?: Date) => Promise<void> = async () => {};
