import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Compared, FigureMoved, RoundDeps } from "@/lib/comparison";
import { db } from "@/platform/db/client";
import { answer, enquiryCount, followedPhrase, phrase, positionReading, question, questionSet, run, runScore, site } from "@/platform/db/schema";
import { asked, newMember, newSite } from "@/test/sites";
import { levelsOf } from "./levels";

beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

const at = (month: number, day = 1) => new Date(Date.UTC(2026, month - 1, day, 10));
type Given = { points: (number | null)[]; score?: number | null; rules?: number; bing?: boolean; missing?: string[]; questions?: number; reader?: string };
/** The first of them is point zero, the others came one a month from February on. */
async function scored(given: Given[]) {
  const { id: siteId } = await newSite("example.com", { timeZone: "UTC" });
  const [set] = await db.insert(questionSet).values({ siteId, version: 1 }).returning();
  const [{ id: questionId }] = await db.insert(question).values(await asked(siteId, set.id, 1, "Ile kosztuje naprawa?")).returning();
  const ids: string[] = [];
  for (const [i, { points, score = 50, rules = 4, bing = true, questions = 1, reader = "a", missing = ["title", "robots", "bing_current", "sitemap_missing"] }] of given.entries()) {
    const [{ id: runId }] = await db.insert(run).values({ siteId, kind: i ? "cycle" : "point_zero", status: "done", createdAt: at(i + 1), finishedAt: at(i + 1) }).returning();
    await db.insert(answer).values({ siteId, runId, questionId, platform: "chatgpt", origin: "app", repetition: 1, attempt: 1, state: "valid", basis: "searched", text: "Polecam.", language: "pl", answeredAt: at(i + 1) });
    await db.insert(runScore).values({ siteId, runId, version: 1, rulesVersion: rules, score, bottleneck: null, gate: [], inputs: { bing, businessType: "local_service", questionSet: questions, reader }, stages: points.map((one, k) => ({ stage: k + 1, verdict: null, points: one, decided: [], missing: one === 3 ? [] : missing, unread: [] })) });
    ids.push(runId);
  }
  return { siteId, ids };
}
const UNREAD: RoundDeps = { compare: async () => ({ state: "unread" }), phrases: async () => null };
/** What each measurement says of itself: hits of ten by figure. */
const saying = (runs: Record<string, Partial<Record<FigureMoved["metric"], number>>>): RoundDeps => ({
  phrases: async () => null,
  compare: async (_, base, id) => {
    expect(base).toBe(id);
    return { state: "ok", figures: Object.entries(runs[id] ?? {}).map(([metric, hits]) => ({ metric, basis: "searched", now: { hits, of: 10 } })) } as unknown as Compared;
  },
});

describe("[E.9] levels", () => {
  it("are won at three points and lost with the date and the reason, against point zero and the round before", async () => {
    const { siteId } = await scored([{ points: [1, 3, 2, 2, 2], score: 40 }, { points: [3, 3, 2, 2, 2], score: 60 }, { points: [2, 3, 2, 1, null], score: 55 }, { points: [2, 3, 3, 2, null], score: 57 }]);
    const { levels, score } = (await levelsOf(siteId, UNREAD))!;
    expect(levels[0]).toEqual({ stage: 1, now: 2, zero: 1, previous: 2, sinceZero: "better", sincePrevious: "same", differs: null, isWon: false, lost: { at: at(3), why: ["title", "robots", "bing_current", "sitemap_missing"] }, missing: ["title", "robots", "bing_current"] });
    expect(levels[1]).toMatchObject({ isWon: true, lost: null, missing: [], sinceZero: "same" });
    expect(levels[2]).toMatchObject({ isWon: true, sinceZero: "better", sincePrevious: "better" });
    expect(levels[4]).toMatchObject({ now: null, isWon: false, lost: null, sinceZero: null });
    expect(score).toMatchObject({ now: 57, zero: 40, previous: 55, sincePrevious: "better", best: { score: 60, at: at(2) } });
  });

  it("are not lost through other rules or a source that was connected later", async () => {
    const { siteId } = await scored([{ points: [3, 3, 3, 3, 3], rules: 3, score: 100 }, { points: [2, 2, 2, 2, 2], score: 66, bing: false }, { points: [1, 2, 2, 2, 2], score: 60 }]);
    const { levels, score } = (await levelsOf(siteId, UNREAD))!;
    expect(levels.map(({ lost }) => lost)).toEqual([null, null, null, null, null]);
    expect(levels[0]).toMatchObject({ sinceZero: null, sincePrevious: null });
    expect(levels[1]).toMatchObject({ sinceZero: null, sincePrevious: "same" });
    expect(score).toMatchObject({ sinceZero: null, sincePrevious: null, best: { score: 60 } });
  });

  it("[L.2] are not compared where they rest on other questions or on another reader, and say so", async () => {
    const won = { points: [3, 3, 3, 3, 3], score: 100 };
    const less = { points: [2, 2, 2, 2, 2], score: 66 };
    const seen = async (now: Given) => {
      await db.delete(site);
      const { levels, score } = (await levelsOf((await scored([won, now])).siteId, UNREAD))!;
      return { sides: levels.map(({ sinceZero }) => sinceZero), lost: levels.map(({ lost }) => !!lost), differs: [...levels, score].map(({ differs }) => differs), score: score.sinceZero, best: score.best?.score };
    };
    expect(await seen({ ...less, questions: 2 })).toEqual({ sides: [null, "worse", "worse", null, null], lost: [false, true, true, false, false], differs: ["questions", null, null, "questions", "questions", "questions"], score: null, best: 66 });
    expect(await seen({ ...less, reader: "b" })).toEqual({ sides: ["worse", "worse", "worse", null, null], lost: [true, true, true, false, false], differs: [null, null, null, "reading", "reading", "reading"], score: null, best: 66 });
    expect(await seen(less)).toMatchObject({ score: "worse", best: 100, differs: [null, null, null, null, null, null] });
  });

  it("have nothing to be compared with at point zero, and there are none before it", async () => {
    const { siteId } = await scored([{ points: [1, 3, 2, 2, 2] }]);
    expect((await levelsOf(siteId, UNREAD))!.levels[0]).toMatchObject({ now: 1, zero: 1, previous: null, sinceZero: null, sincePrevious: null });
    const { id } = await newSite("example.pl");
    expect(await levelsOf(id, UNREAD)).toBeNull();
  });
});

describe("[E.9] milestones", () => {
  it("come once each, with the date and the proof, and what was so before is no success", async () => {
    const { siteId, ids } = await scored([{ points: [3, 2, 2, 2, 2] }, { points: [3, 3, 3, 3, 3] }, { points: [3, 3, 3, 3, 3] }]);
    const { milestones } = (await levelsOf(siteId, saying({ [ids[0]]: { buying_presence: 1, own_cited: 0, facts_correct: 9 }, [ids[1]]: { buying_presence: 5, own_cited: 1, facts_correct: 10 }, [ids[2]]: { own_cited: 2, facts_correct: 10 } })))!;
    const proof = (i: number) => `/sites/${siteId}/runs/${ids[i]}`;
    expect(milestones).toEqual([
      { key: "named", at: at(1), isFromStart: true, href: proof(0) },
      { key: "level", at: at(1), isFromStart: true, href: proof(0) },
      { key: "cited", at: at(2), isFromStart: false, href: proof(1) },
      { key: "facts_correct", at: at(2), isFromStart: false, href: proof(1) },
      { key: "all_levels", at: at(2), isFromStart: false, href: proof(1) },
    ]);
    // Without the answers of point zero nobody knows what is new.
    expect((await levelsOf(siteId, UNREAD))!.milestones.map(({ key }) => key)).toEqual(["level", "all_levels"]);
  });

  it("in Google need the middle of seven readings, and the first readings of a phrase are where it began", async () => {
    const { siteId } = await scored([{ points: [1, 1, 1, 1, 1] }]);
    const addedBy = await newMember();
    const follow = async (text: string, surface: "google" | "maps", ranks: number[]) => {
      const [{ id: phraseId }] = await db.insert(phrase).values({ siteId, text, country: "PL", language: "pl", origin: "idea" }).returning();
      const [{ id: followedId }] = await db.insert(followedPhrase).values({ siteId, phraseId, purpose: "offer", locationCode: 1, core: true, onMaps: true, addedBy }).returning();
      await db.insert(positionReading).values(ranks.map((rank, i) => ({ siteId, followedId, surface, day: `2026-02-${String(i + 1).padStart(2, "0")}`, rank, url: "https://example.com/", depth: 40 })));
    };
    await follow("naprawa ekspresu", "google", [9, 9, 9, 1, 9, 9, 9, 2, 3, 2]);
    await follow("serwis ekspresów", "maps", [1, 1, 1, 1, 9, 9, 9]);
    const day = (value: number) => new Date(Date.UTC(2026, 1, value, 12));
    expect((await levelsOf(siteId, UNREAD))!.milestones).toEqual([
      { key: "maps_top3", at: day(7), isFromStart: true, href: `/sites/${siteId}/google` },
      { key: "phrase_top3", at: day(10), isFromStart: false, href: `/sites/${siteId}/google` },
    ]);
  });

  it("count the first month with a customer who named an assistant", async () => {
    const { siteId } = await scored([{ points: [1, 1, 1, 1, 1] }]);
    await db.insert(enquiryCount).values([{ siteId, month: "2026-02-01", count: 0 }, { siteId, month: "2026-03-01", count: 2 }]);
    const first = async () => (await levelsOf(siteId, UNREAD))!.milestones;
    expect(await first()).toEqual([{ key: "ai_enquiry", at: new Date(Date.UTC(2026, 2, 1, 12)), isFromStart: false, href: `/sites/${siteId}/traffic?part=enquiries` }]);
    await db.insert(enquiryCount).values({ siteId, month: "2026-01-01", count: 1 });
    expect(await first()).toMatchObject([{ isFromStart: true }]);
  });
});
