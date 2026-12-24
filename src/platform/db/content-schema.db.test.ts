import { afterAll, expect, it } from "vitest";
import { asked, newSite } from "@/test/sites";
import { db } from "./client";
import { firm, page, pageCard, question, questionSet, run, siteProbe, topicAnswer } from "./schema";

afterAll(() => db.$client.end());
const refusal = (work: Promise<unknown>) => work.then(() => "stored", (error: { cause?: { constraint?: string; message?: string } }) => error.cause?.constraint ?? error.cause?.message ?? String(error));

it("a card, a probe of a competitor and an answer about a question say only what holds together", async () => {
  const { id: siteId } = await newSite("content-schema.example");
  const [[{ id: runId }], [{ id: pageId }], [{ id: firmId }], [set]] = await Promise.all([
    db.insert(run).values({ siteId, kind: "trial" }).returning(),
    db.insert(page).values({ siteId, address: "/oferta" }).returning(),
    db.insert(firm).values({ siteId, name: "Rival", host: "rival.example", reason: "seen" }).returning(),
    db.insert(questionSet).values({ siteId, version: 1 }).returning(),
  ]);
  const card = { siteId, runId, address: "/oferta", pageId, promptVersion: 1, result: {}, model: "m" };
  expect(await refusal(db.insert(pageCard).values(card))).toBe("stored");
  expect(await refusal(db.insert(pageCard).values(card))).toBe("page_card_once");
  expect(await refusal(db.insert(pageCard).values({ ...card, address: "/a", firmId }))).toBe("page_card_owner_check");
  expect(await refusal(db.insert(pageCard).values({ ...card, address: "/a", problem: "refused" }))).toBe("page_card_result_check");
  expect(await refusal(db.insert(pageCard).values({ ...card, address: "/a", result: null, model: null }))).toBe("page_card_result_check");

  const probe = { siteId, runId, address: "https://rival.example/", problem: "robots_refused", at: new Date() };
  expect(await refusal(db.insert(siteProbe).values({ ...probe, kind: "firm_content" }))).toBe("site_probe_firm_check");
  expect(await refusal(db.insert(siteProbe).values({ ...probe, kind: "firm_content", firmId }))).toBe("stored");

  const [{ topicId }] = await db.insert(question).values(await asked(siteId, set.id, 1, "Ile to kosztuje?")).returning();
  const said = { runId, topicId: topicId!, model: "m", promptVersion: 1 };
  expect(await refusal(db.insert(topicAnswer).values({ ...said, state: "yes" }))).toBe("topic_answer_quote_check");
  expect(await refusal(db.insert(topicAnswer).values({ ...said, state: "partly", pageId, quote: "Od 200 zł" }))).toBe("topic_answer_quote_check");
  expect(await refusal(db.insert(topicAnswer).values({ ...said, state: "no", missing: "cena" }))).toBe("stored");
});
