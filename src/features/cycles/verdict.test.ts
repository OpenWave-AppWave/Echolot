import { describe, expect, it } from "vitest";
import type { Compared, Side } from "@/lib/comparison";
import { isCitedIn, type Judging, verdictOf } from "./verdict";

const moved = (side: Side | null, noise: number | null = 0.1, of = 10) => ({ then: { hits: 1, of: 10 }, now: { hits: of && 6, of }, noise, side });
const GOOD: Judging = { closed: "done", isStillThere: false, isRead: true, isLast: false, why: null, moved: moved("better"), isOffSite: false, isCited: true, hasOthers: false };
const say = (more: Partial<Judging>) => {
  const found = verdictOf({ ...GOOD, ...more });
  return found && ("why" in found ? found.why : found.word);
};

describe("[M.4] the verdict on a task", () => {
  it("credits a change only when nothing else explains the figure", () => {
    expect(say({})).toBe("helped");
    expect(say({ isCited: false })).toBe("not_cited");
    expect(say({ hasOthers: true })).toBe("other_changes");
    expect(say({ isOffSite: true })).toBe("off_site");
  });

  it("says worse and no change whoever caused it", () => {
    expect(say({ moved: moved("same") })).toBe("no_change");
    expect(say({ moved: moved("worse"), isCited: false, hasOthers: true })).toBe("worse");
  });

  it("[E.6] waits once for a sign that the page was read again, and then says that nobody knows", () => {
    expect(say({ isRead: false })).toBe("too_early");
    expect(say({ isRead: false, isLast: true })).toBe("no_sign");
    expect(say({ isRead: false, moved: moved("worse") })).toBe("too_early");
  });

  it("gives the reason when it cannot be given", () => {
    expect(verdictOf({ ...GOOD, closed: "dismissed" })).toBeNull();
    expect(say({ closed: "gone" })).toBe("left");
    expect(say({ isStillThere: true, isRead: false })).toBe("still_there");
    expect(say({ why: "reading_differs", moved: null })).toBe("reading_differs");
    expect(say({ moved: null })).toBe("no_data");
    expect(say({ moved: moved(null, 0.1, 0) })).toBe("no_data");
    expect(say({ moved: moved(null, null) })).toBe("no_noise");
    // A few answers with a known noise are still too few.
    expect(say({ moved: moved(null) })).toBe("no_data");
  });
});

it("[O.7] a change is credited to a page only when an answer that got better cites it", () => {
  const compared = { state: "ok", cited: [{ page: "example.com/cennik", answers: 2, better: ["a"] }, { page: "example.com", answers: 5, better: [] }] } as unknown as Compared;
  expect(isCitedIn(compared, ["example.com/cennik"], null)).toBe(true);
  expect(isCitedIn(compared, ["example.com/cennik"], "a")).toBe(true);
  expect(isCitedIn(compared, ["example.com/cennik"], "b")).toBe(false);
  expect(isCitedIn(compared, ["example.com"], null)).toBe(false);
  // Nobody knows which page was changed.
  expect(isCitedIn(compared, [], null)).toBe(false);
  expect(isCitedIn(compared, null, null)).toBe(true);
  expect(isCitedIn({ state: "unread" }, null, null)).toBe(false);
});
