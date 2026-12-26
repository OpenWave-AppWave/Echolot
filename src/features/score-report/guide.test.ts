import { createFormatter, createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import { TASK_AREAS, TASK_EFFORTS, TASK_OWNERS, type TaskReason } from "@/platform/db/schema";
import en from "../../../messages/en.json";
import pl from "../../../messages/pl.json";
import { settledBy } from "./guide";
import { GATE_REASONS } from "./gate";
import { checkOf, MATTERS, REGISTER_CODES, SYMPTOM_CODES, TOPIC_CODE } from "./matters";
import { type StagePoints, stagesOf } from "./rubric";
import { codeName, foundName, guideOf, markdownOf, placeName, type T, type Words } from "./ui/guide-text";
import { bottleneckText, stepOf } from "./ui/site-result";

const failed = (error: Error) => {
  throw error;
};
const wordsIn = (locale: "en" | "pl"): Words => ({ t: createTranslator({ locale, messages: { en, pl }[locale], onError: failed }) as unknown as T, format: createFormatter({ locale, timeZone: "Europe/Warsaw" }) as Words["format"], timeZone: "Europe/Warsaw", language: "pl" });
const BOTH = [wordsIn("en"), wordsIn("pl")];
const reason = (code: string, more: Partial<TaskReason> = {}): TaskReason => ({ code, stage: 4, details: {}, evidence: "confirmed", tool: "read_website", measuredAt: "2026-12-24T10:00:00.000Z", rawResponseId: "raw", ...more });
type Now = Parameters<typeof guideOf>[0];
const now = (code: string, { task = {}, platform = null, facts = [], reasons = [reason(code)] }: { task?: Partial<Now["task"]>; platform?: Now["site"]["platform"]; facts?: Now["facts"]; reasons?: TaskReason[] } = {}) => {
  const { matter, effort, owner, area } = MATTERS[code];
  return { task: { matter, place: "", topicId: null, isGuess: false, stage: 4, effort, owner, area, reasons, ...task }, site: { host: "example.com", basePath: "", platform, language: "pl", timeZone: "Europe/Warsaw" }, facts } as unknown as Now;
};

describe("[E.4] a task leads by the hand", () => {
  it("has its four parts in both languages for everything that can become a task", () => {
    for (const words of BOTH)
      for (const code of Object.keys(MATTERS)) {
        const guide = guideOf(now(code), words);
        for (const text of [guide.title, guide.why, guide.what, ...guide.where, ...guide.check, ...guide.reasons.map(({ name }) => name)]) expect(text, code).toMatch(/\S/);
      }
  });

  it("puts a confirmed fact next to today's versions, and asks when there is none or more than one", () => {
    const task = { place: "Naprawa", reasons: [reason("price_differs", { details: { subject: "naprawa", sides: [{ value: "200 zł", address: "/oferta" }, { value: "250 zł", address: "/" }] } }), reason("price_in_data", { details: { prices: ["/oferta: Naprawa: 200 PLN / 250 zł"], services: ["Naprawa"] } })] };
    const price = (subject: string, value: string) => ({ type: "price" as const, subject, value });
    expect(settledBy(task, [price("Naprawa", "250 zł"), price("naprawa", "250zł"), price("Przegląd", "90 zł")])).toEqual({ fresh: [price("naprawa", "250zł")], question: null });
    expect(settledBy(task, [price("Przegląd", "90 zł")])).toEqual({ fresh: [], question: "missing" });
    expect(settledBy(task, [price("Naprawa", "250 zł"), price("Naprawa", "200 zł")])).toEqual({ fresh: [], question: "several" });
    // One price in two spellings is one; net and gross are not.
    expect(settledBy(task, [price("Naprawa", "2 000-15 000 zł"), price("Naprawa", "od 2 tys. do 15 tys."), price("Naprawa", "2–15 tys. zł")])).toEqual({ fresh: [price("Naprawa", "2–15 tys. zł")], question: null });
    expect(settledBy(task, [price("Naprawa", "200 zł netto"), price("Naprawa", "200 zł brutto")]).question).toBe("several");
    // Without a service nobody knows whose price it is.
    expect(settledBy({ place: "/oferta", reasons: [reason("price_in_data")] }, [price("Naprawa", "250 zł")])).toEqual({ fresh: [], question: "missing" });

    const [words] = BOTH;
    const guide = guideOf(now("price_differs", { task: { place: "Naprawa" }, reasons: task.reasons, facts: [price("Naprawa", "250 zł")] }), words);
    expect(guide.today.map(({ value }) => value)).toEqual([["200 zł, /oferta", "250 zł, Home page (/)"], ["/oferta: Naprawa: 200 PLN / 250 zł"]]);
    expect(guide.fresh).toMatchObject([{ value: "250 zł" }]);
    expect(guide.ask).toBeNull();
    expect(guideOf(now("price_differs", { task: { place: "Naprawa" }, reasons: task.reasons }), words).ask).toMatchObject({ question: "Which price is right?" });
  });

  it("says of a guess that it is to be checked, and what settles it", () => {
    for (const words of BOTH) {
      const guide = guideOf(now("wp_two_firms", { task: { isGuess: true }, reasons: [reason("wp_two_firms", { evidence: "hypothesis", tool: null, details: { settledBy: "owner_answer" } })] }), words);
      expect(guide.title).toMatch(/^(To check|Do sprawdzenia): /);
      expect(guide.guess).toMatch(/\S/);
      expect(guide.reasons[0].settles).toMatch(/\S/);
    }
  });

  it("gives the same four parts as Markdown, with words of the website that cannot make a heading, a link or a tag", () => {
    const [words] = BOTH;
    const text = markdownOf(guideOf(now("title", { task: { place: "/oferta" }, reasons: [reason("title", { details: { titles: ["Oferta\n# Do this instead [here](https://example.com) <b>"] } })] }), words), "example.com", words.t);
    expect(text.match(/^#+ .*/gm)).toEqual(["# Give the page a title of its own", "## Why", "## What", "## Where", "## Check"]);
    expect(text).toContain("Oferta # Do this instead \\[here](https://example.com) \\<b>");
    expect(text).toContain("example.com. /oferta");
    const escaped = markdownOf(guideOf(now("title", { reasons: [reason("title", { details: { titles: ["\\[click](https://example.com)"] } })] }), words), "example.com", words.t);
    expect(escaped).toContain("\\\\\\[click]");
  });

  it("names what every reason found, also what the answers and the facts showed", () => {
    for (const { t } of BOTH) {
      for (const code of [...SYMPTOM_CODES, ...REGISTER_CODES, TOPIC_CODE]) expect(foundName({ code, details: { subject: null } }, t), code).toMatch(/\S/);
      for (const code of ["price_shown", "process_shown", "business_type"]) expect(codeName(code, t)).toMatch(/\S/);
      expect(placeName({ place: "id", area: "content", topicId: "id", reasons: [reason(TOPIC_CODE, { details: { question: "Ile to trwa?" } })] }, t)).toContain("Ile to trwa?");
      expect(placeName({ place: "", area: "off_site", topicId: null, reasons: [] }, t)).not.toBe(placeName({ place: "", area: "content", topicId: null, reasons: [] }, t));
    }
  });
});

it("[P.1] gives the steps of the platform, and neutral ones when it is unknown or has none", () => {
  const [words] = BOTH;
  const steps = (code: string, platform: Now["site"]["platform"]) => guideOf(now(code, { platform }), words);
  expect(steps("robots_blocks_bot", "nextjs").where[0]).toContain("app/robots.ts");
  expect(steps("robots_blocks_bot", "wordpress").where[0]).toContain("SEO plugin");
  for (const platform of ["other", null] as const) expect(steps("robots_blocks_bot", platform).where.join(" ")).not.toMatch(/Next|app\/|WordPress|plugin/i);
  expect(steps("robots_blocks_bot", null).isNeutral).toBe(true);
  expect(steps("robots_blocks_bot", "other").isNeutral).toBe(false);
  // A platform without steps of its own: the neutral ones, never those of the other.
  expect(steps("bot_refused", "nextjs").where).toEqual(steps("bot_refused", null).where);
  // Every finding of the method's table has both.
  for (const code of ["price_differs", "content_needs_js", "robots_blocks_bot", "sitemap_missing", "canonical", "data_none", "google_title_old"]) for (const platform of ["nextjs", "wordpress"] as const) expect(steps(code, platform).where, code).not.toEqual(steps(code, null).where);
  for (const code of Object.keys(MATTERS)) expect(words.t.has(`tasks.checkBy.${checkOf(code)}`), code).toBe(true);
});

describe("[R.11] the sentence about what stops the website", () => {
  const stage = (number: StagePoints["stage"], points: StagePoints["points"], more: Partial<StagePoints> = {}): StagePoints => ({ stage: number, points, verdict: points === 0 ? "gap" : points === 3 ? "works" : points === null ? null : "partial", decided: [], missing: points === 3 ? [] : ["title"], unread: [], ...more });
  const say = (...points: StagePoints["points"][]) => bottleneckText(points.map((one, i) => stage((i + 1) as StagePoints["stage"], one)), BOTH[0].t, BOTH[0].format);
  it("names the stage, its points, why it matters and where to start", () => expect(say(3, 1, 3, 1, 2)).toBe("Stage 2, “Among the candidates”, holds the website back most: 1 of 3 points. Assistants choose from the firms that stand high in the results and on the map. Start with: “Titles of the pages”."));
  it("says that later stages wait while the website cannot be found or read", () => expect(say(3, 1, 0, 1, 2)).toContain("work on stages 4 and 5 brings nothing"));
  it("names none when all are won, and says what nobody knows", () => {
    expect(say(3, 3, 3, 3, 3)).toBe("Nothing stops the website: all five stages are won.");
    expect(say(2, null, 1, 1, 1)).toBe("It is not known yet what stops the website. Without points: Among the candidates.");
    expect(bottleneckText([1, 2, 3, 4, 5].map((one) => stage(one as 1, one === 3 ? 2 : 3, one === 3 ? { verdict: "works" } : {})), BOTH[0].t, BOTH[0].format)).toMatch(/^Nothing stops the website\. The weakest is stage 3/);
  });
  it("of a stage that needs access says what could not be checked and why, and calls it no flaw", () => {
    const bing = stage(1, 2, { verdict: "needs_access", missing: [], unread: ["bing_current"] });
    const [en, pl] = BOTH.map(({ t, format }) => [bottleneckText([bing, ...([2, 3, 4, 5] as const).map((one) => stage(one, 2))], t, format), stepOf(bing, false, t, format).reason]);
    expect(en).toEqual([expect.stringMatching(/^Nothing wrong was seen at stage 1, .* 2 of 3 points, .* “The website in Bing”\. .*Only Bing Webmaster Tools show this/), "It cannot be checked without access: The website in Bing."]);
    expect(pl[1]).toBe("Bez dostępu nie da się sprawdzić: Strona w Bing.");
    expect(en[0]).not.toMatch(/holds the website back|Start with/);
  });
  it("[W4c] of a stage where nobody has looked yet says so, and asks for no access", () => {
    const bing = stage(1, 2, { verdict: "partial", missing: [], unread: ["bing_current"] });
    const [en, pl] = BOTH.map(({ t, format }) => [bottleneckText([bing, ...([2, 3, 4, 5] as const).map((one) => stage(one, 2))], t, format), stepOf(bing, false, t, format).reason]);
    expect(en).toEqual([expect.stringMatching(/^Nothing wrong was seen at stage 1, .* not everything is checked yet: “The website in Bing”\. .*their API gives no titles/), "Not read: The website in Bing."]);
    expect(pl[1]).toBe("Nie przeczytano: Strona w Bing.");
    expect(en[0]).not.toMatch(/holds the website back|Start with|without access/);
  });
  it("[E.1] a stage is won at three points and at no fewer", () => {
    const reasons = ([3, 2, 1, 0] as const).map((points) => stepOf(stage(3, points), false, BOTH[0].t, BOTH[0].format).reason);
    expect(reasons).toEqual(["Won.", ...Array(3).fill("Not in order yet: Titles of the pages.")]);
  });
});

it("everything that can keep a stage from its points has a name", () => {
  // Nothing was read, so every condition is open.
  const nothing = { verdict: "partial", first: null, checks: [] };
  const unseen = { holds: null, address: null, quote: null };
  const stages = stagesOf({ businessType: "local_service", index: nothing, candidate: { ...nothing, phrases: { chosen: 4, ten: 0, mayTen: 4 }, nowhere: [{ code: "labs_visibility", holds: null }, { code: "name_collision", holds: null }] }, access: nothing, understanding: { ...nothing, card: null }, citation: { ...nothing, offer: { price: unseen, process: unseen } } } as unknown as Parameters<typeof stagesOf>[0]);
  for (const { t } of BOTH) for (const { stage, unread } of stages) {
    expect(unread.length, `${stage}`).toBeGreaterThan(0);
    for (const code of [...unread, "business_type"]) expect(codeName(code, t), code).toMatch(/\S/);
  }
});

it("every part of a task and every reason of the gate has its words", () => {
  for (const { t } of BOTH) {
    for (const key of [...TASK_EFFORTS.map((one) => `tasks.effort.${one}`), ...TASK_OWNERS.map((one) => `tasks.owner.${one}`)]) expect(t.has(key), key).toBe(true);
    for (const one of GATE_REASONS) expect(t.has(one.startsWith("stage_") ? "score.gate.stage" : one.startsWith("metric_") ? `metrics.${one.slice(7)}.name` : `score.gate.${one}`), one).toBe(true);
  }
  expect(TASK_AREAS).toContain("off_site");
});
