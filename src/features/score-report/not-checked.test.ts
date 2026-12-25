import { expect, it } from "vitest";
import { ACCESSES, notCheckedOf } from "./not-checked";
import { PANEL_SETTINGS } from "@/platform/db/schema";
import type { StagePoints } from "./rubric";

const stages = (...points: (0 | 1 | 2 | 3 | null)[]): StagePoints[] => points.map((one, i) => ({ stage: (i + 1) as 1, points: one, verdict: null, decided: [], missing: [], unread: [] }));
const ready = { state: "ready", reason: null };

it("[R.10] what was not checked is never empty: the accesses are asked for also when every check was read", () => {
  expect(notCheckedOf({ scored: { stages: stages(1, 2, 3, 2, 1), notChecked: [] }, platforms: [{ platform: "chatgpt", plan: ready, asked: 3, missing: [] }], answers: [] })).toEqual({ isScored: true, stages: [], gaps: [], checks: [], bing: null, accesses: ACCESSES, unread: [], apart: [], panels: PANEL_SETTINGS, byHand: [] });
  expect(ACCESSES).toHaveLength(8);
});

it("[R.10] names the stages without points, and says when nothing was scored", () => {
  expect(notCheckedOf({ scored: { stages: stages(1, null, 3, 2, null), notChecked: ["bing_current"] }, platforms: [], answers: [] })).toMatchObject({ isScored: true, stages: [2, 5], checks: ["bing_current"] });
  expect(notCheckedOf({ scored: null, platforms: [], answers: [] })).toMatchObject({ isScored: false, stages: [], checks: [] });
});

it("[R.10] names every assistant that was not asked, with the reason, and the answers that did not come or were not read", () => {
  const read = (standing: string) => ({ platform: "chatgpt" as const, outcome: { standing } });
  const { gaps } = notCheckedOf({
    scored: null,
    platforms: [
      { platform: "chatgpt", plan: ready, asked: 6, missing: [{}, {}] },
      { platform: "gemini", plan: { state: "not_asked", reason: "language_not_supported" }, asked: 6, missing: [{}, {}, {}] },
      { platform: "claude", plan: null, asked: 6, missing: [{}] },
    ],
    answers: [read("ours"), read("unread"), read("absent"), read("unread")],
  });
  expect(gaps).toEqual([
    { platform: "chatgpt", kind: "missing", count: 2, of: 6 },
    { platform: "chatgpt", kind: "unread", count: 2, of: 4 },
    { platform: "gemini", kind: "not_asked", reason: "language_not_supported" },
    { platform: "claude", kind: "not_reached" },
  ]);
});

it("a connected source is no longer asked for, a skipped or a broken one is", () => {
  const { accesses, unread } = notCheckedOf({ scored: null, platforms: [], answers: [], connected: ["gsc"] });
  // Access is there, and still nothing of it was looked at.
  expect(unread).toEqual(["search_console"]);
  expect(accesses).not.toContain("search_console");
  expect(accesses).toContain("ga4");
  expect(accesses).toHaveLength(ACCESSES.length - 1);
});

it("a source Echolot has read is neither asked for nor listed as not looked at, and is named as read apart", () => {
  const { accesses, unread } = notCheckedOf({ scored: null, platforms: [], answers: [], connected: ["gsc", "ga4"], read: ["gsc"] });
  expect(unread).toEqual(["ga4"]);
  expect(notCheckedOf({ scored: null, platforms: [], answers: [], read: ["gsc"] }).apart).toEqual(["search_console"]);
  expect(accesses).not.toContain("search_console");
  expect(accesses).not.toContain("ga4");
});

it("[P.4] a setting of a panel is listed as not checked until a person confirms it", () => {
  const { panels } = notCheckedOf({ scored: null, platforms: [], answers: [], confirmed: [{ setting: "gsc_ai", at: new Date() }, { setting: "listings", at: new Date() }] });
  expect(panels).toEqual(["cloudflare", "ga4", "wikidata"]);
});

it("[W4c] a connected Bing is not asked for; the check says that its API gives no title, or that it is a new source since the run", () => {
  const of = (bing?: boolean, checks = ["bing_current"], connected: "bing"[] = ["bing"]) => notCheckedOf({ scored: { stages: stages(2, 2, 2, 2, 2), notChecked: checks, bing }, platforms: [], answers: [], connected });
  expect(of(true)).toMatchObject({ bing: "untold", unread: [], checks: ["bing_current"] });
  expect(of(true).accesses).not.toContain("bing_webmaster_tools");
  expect(of(false).bing).toBe("later");
  expect(of(true, []).bing).toBeNull();
  expect(of(false, ["bing_current"], [])).toMatchObject({ bing: null, accesses: expect.arrayContaining(["bing_webmaster_tools"]) });
});
