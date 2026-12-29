import type { PlaceCheck, PlaceState } from "./link-schema";

// What a stored place for a link says. The feature of links writes it; its page, the queue of tasks and the page of competitors read it.

/** A paid placement whose link does not say that it is one. Google prefers `rel="sponsored"` and also takes `nofollow`. */
export const isPlainPaid = ({ isPaid, state, checked }: { isPaid: boolean; state: PlaceState; checked: PlaceCheck | null }) =>
  isPaid && state === "linked" && !!checked?.pages.some((one) => one.outcome === "link" && !one.kinds.includes("sponsored") && !one.kinds.includes("nofollow"));

/** Addresses of ours that did not work when our own visit followed a link of somebody else to them. */
export const deadLinks = ({ checked }: { checked: PlaceCheck | null }) => [...new Set((checked?.pages ?? []).flatMap((one) => (one.outcome === "dead_link" ? [one.to] : [])))];
