import type { Compared, Moved, NotCompared, Verdict } from "@/lib/comparison";

/** What is known of a task of a round once a measurement can judge it. */
export type Judging = {
  closed: "done" | "dismissed" | "gone";
  /** The measurement still found the matter after it was done. */
  isStillThere: boolean;
  /** Somebody read a changed page again before the measurement, or there is no page to be read. */
  isRead: boolean;
  /** The second look, 28 days after the last change: nobody waits any longer. */
  isLast: boolean;
  /** Why its figure cannot be compared. Null: it can. */
  why: NotCompared | null;
  moved: Moved | null;
  isOffSite: boolean;
  /** An answer that got better cites the changed page. */
  isCited: boolean;
  /** Another task of the round should move the same figure, or the website changed in another way meanwhile. */
  hasOthers: boolean;
};

/** Whether a change helped, as far as it can be proven: the first that applies. Null: it was dismissed, so nothing was changed. */
export function verdictOf({ closed, isStillThere, isRead, isLast, why, moved, isOffSite, isCited, hasOthers }: Judging): Verdict | null {
  if (closed === "dismissed") return null;
  if (closed === "gone") return { word: "unknown", why: "left" };
  if (isStillThere) return { word: "unknown", why: "still_there" };
  if (!isRead) return isLast ? { word: "unknown", why: "no_sign" } : { word: "too_early" };
  if (why) return { word: "unknown", why };
  if (!moved?.then.of || !moved.now.of) return { word: "unknown", why: "no_data" };
  // Where the noise is known and there is no word all the same, the answers are too few to speak of.
  if (!moved.side) return { word: "unknown", why: moved.noise === null ? "no_noise" : "no_data" };
  if (moved.side === "same") return { word: "no_change" };
  if (moved.side === "worse") return { word: "worse" };
  if (isOffSite) return { word: "unknown", why: "off_site" };
  if (!isCited) return { word: "unknown", why: "not_cited" };
  return hasOthers ? { word: "unknown", why: "other_changes" } : { word: "helped" };
}

/** Whether an answer that got better cites one of these pages. `pages` null: the change is one of the whole website, so any page of it will do. `key`: of the one question that counts. */
export const isCitedIn = (compared: Compared | null, pages: string[] | null, key: string | null) =>
  compared?.state === "ok" && compared.cited.some(({ page, better }) => (!pages || pages.includes(page)) && (key ? better.includes(key) : better.length > 0));
