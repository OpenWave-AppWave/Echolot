export const RANGES = ["1-3", "4-10", "11-20", "beyond"] as const;
export type Range = (typeof RANGES)[number];
/** A place in results that were read down to the 20th. `null`: read and not found, never "not read". */
export const rangeOf = (rank: number | null): Range => (rank === null || rank > 20 ? "beyond" : rank <= 3 ? "1-3" : rank <= 10 ? "4-10" : "11-20");
