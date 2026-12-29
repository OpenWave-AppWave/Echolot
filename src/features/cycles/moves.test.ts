import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Compared, FigureMoved } from "@/lib/comparison";
import { figureOf, isSameFigure } from "./moves";

const figure = (metric: FigureMoved["metric"], hits: number, basis: FigureMoved["basis"] = "searched"): FigureMoved => ({ metric, basis, then: { hits: 1, of: 10 }, now: { hits, of: 10 }, noise: 0.1, side: "better" });
const same = figure("own_cited", 0);
const compared: Compared = {
  state: "ok", pairs: { shared: 2, of: 2 }, gone: [], figures: [figure("buying_presence", 9, "memory"), figure("buying_presence", 4), figure("facts_correct", 5)], levels: { found: same, mentioned: same, recommended: same, first: same },
  questions: [
    { key: "a", question: "Ile kosztuje naprawa?", topicId: "price", figures: [figure("own_cited", 2), figure("buying_presence", 6)] },
    { key: "b", question: "Jak czyścić ekspres?", topicId: "advice", figures: [figure("own_cited", 3)] },
  ],
  cited: [], wrong: [], domains: [], mentions: [], models: [],
};
const aim = (matter: string, topicId: string | null = null) => ({ matter, topicId });

describe("[M.4] the figure of a task", () => {
  it("exists for every matter that a measurement proposes; phrases that a member chose, an article and the mark of a paid link have none", () => {
    // The table belongs to another feature, which does not give it away.
    const table = readFileSync("src/features/score-report/matters.ts", "utf8");
    const matters = [...new Set([...table.matchAll(/ does\("(\w+)"/g)].map(([, matter]) => matter))];
    expect(matters.length).toBeGreaterThan(50);
    expect(matters.filter((matter) => !figureOf(aim(matter), compared, null))).toEqual(["page_for_phrases", "offer_page", "article", "paid_links"]);
    expect(figureOf(aim("something_else"), compared, null)).toBeNull();
  });

  it("is that of the answers that searched, and no data where the comparison has none", () => {
    expect(figureOf(aim("reviews"), compared, null)).toMatchObject({ metric: "buying_presence", moved: { now: { hits: 4 } } });
    expect(figureOf(aim("price_truth"), compared, null)).toMatchObject({ metric: "facts_correct", moved: { now: { hits: 5 } } });
    expect(figureOf(aim("title"), compared, null)).toEqual({ metric: "titles_fresh", key: null, moved: null });
    expect(figureOf(aim("reviews"), { state: "unread" }, null)).toEqual({ metric: "buying_presence", key: null, moved: null });
  });

  it("of an unanswered question comes from the answers to it alone", () => {
    expect(figureOf(aim("answer_question", "price"), compared, null)).toMatchObject({ metric: "buying_presence", key: "a", moved: { now: { hits: 6 } } });
    expect(figureOf(aim("answer_question", "advice"), compared, null)).toMatchObject({ metric: "own_cited", key: "b", moved: { now: { hits: 3 } } });
    expect(figureOf(aim("answer_question", "other"), compared, null)).toEqual({ metric: "own_cited", key: null, moved: null });
  });

  it("of phrases comes from Google", () => {
    const moved = { then: { hits: 1, of: 8 }, now: { hits: 3, of: 8 }, noise: null, side: "better" as const };
    expect(figureOf(aim("phrases"), { state: "unread" }, moved)).toEqual({ metric: "phrases_first_ten", key: null, moved });
  });

  it("is shared by two tasks unless they are about two questions", () => {
    expect(isSameFigure(aim("reviews"), aim("listing"))).toBe(true);
    expect(isSameFigure(aim("reviews"), aim("title"))).toBe(false);
    expect(isSameFigure(aim("answer_question", "price"), aim("answer_question", "advice"))).toBe(false);
    expect(isSameFigure(aim("answer_question", "price"), aim("robots"))).toBe(false);
    expect(isSameFigure(aim("page_for_phrases"), aim("offer_page"))).toBe(false);
  });
});
