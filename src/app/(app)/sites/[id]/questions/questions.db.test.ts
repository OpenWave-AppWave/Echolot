import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../../../messages/en.json";
import { Questions } from "@/features/questions";
import { QuestionMap } from "@/features/score-report";
import { db } from "@/platform/db/client";
import { page, question, questionSet, run, site, topicAnswer } from "@/platform/db/schema";
import { asked, newMember, newSite } from "@/test/sites";

const about = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
vi.mock("next-intl/server", () => ({ getTranslations: async () => createTranslator(about), getFormatter: async () => createFormatter(about) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams(), notFound: () => null }));
beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

/** A site with an approved set of one question. */
async function approved() {
  const { id: siteId } = await newSite("kowalski.example", { brand: "Serwis Kowalski", city: "Kraków", services: ["naprawa ekspresów"], confirmedAt: new Date() });
  const [{ id: setId }] = await db.insert(questionSet).values({ siteId, version: 1 }).returning();
  await db.insert(question).values(await asked(siteId, setId, 1, "Gdzie naprawić ekspres?"));
  await db.update(questionSet).set({ approvedAt: new Date(), approvedBy: await newMember() }).where(eq(questionSet.id, setId));
  return { siteId, setId };
}

/** The map itself, on a site whose questions were held against its pages. */
async function mapped(states: (typeof topicAnswer.$inferInsert)["state"][]) {
  const { siteId, setId } = await approved();
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "point_zero", status: "done", questionSetId: setId }).returning();
  const [{ id: pageId }] = await db.insert(page).values({ siteId, address: "/cennik" }).returning();
  const topics: { id: string; question: string; subject: "price" | "other"; demand: null; aside: boolean }[] = [];
  for (const [i, state] of states.entries()) {
    const { topicId } = await asked(siteId, setId, i + 2, `Ile kosztuje usługa ${i}?`);
    await db.insert(topicAnswer).values({ runId, topicId, state, pageId: state === "no" ? null : pageId, quote: state === "no" ? null : "Od 200 zł.", missing: state === "yes" ? null : "no_fact", model: "example/reader", promptVersion: 1 });
    topics.push({ id: topicId, question: `Ile kosztuje usługa ${i}?`, subject: "price", demand: null, aside: false });
  }
  topics.push({ id: randomUUID(), question: "Kto naprawi młynek?", subject: "other", demand: null, aside: false });
  return { siteId, topics };
}
const map = async (id: string, topics: Parameters<typeof QuestionMap>[0]["topics"], search: Record<string, string> = {}) => renderToStaticMarkup(createElement(NextIntlClientProvider, about as unknown as Parameters<typeof NextIntlClientProvider>[0], await QuestionMap({ id, topics, search })));
const conclusion = (html: string) => /data-testid="conclusion">([^<]*)</.exec(html)?.[1];

it("[T.3] counts only the questions that were held against the pages, and says how many were not", async () => {
  const { siteId, topics } = await mapped(["yes", "partly", "no", "no"]);
  const html = await map(siteId, topics);
  expect(conclusion(html)).toBe("The website fully answers 1 of 4 checked customer questions, 1 without the detail.");
  const bars = /data-testid="question-subjects">[^]*?<\/section>/.exec(html)![0];
  expect(bars).toMatch(/price<\/span><span[^>]*>1 of 4</);
  expect(bars).toContain("bg-destructive");
  // Nobody checked the other subject: it has no bar, and is no zero.
  expect(bars).not.toContain("other");
  expect(bars).toContain("Not checked: 1.");
  expect(html).toMatch(/Kto naprawi młynek\?[^]*?Not checked/);
  // What left the table is explained once, with its rows one press away.
  for (const metric of ["questions_answered", "question_ours", "answers_vacant", "others_cited"]) expect(html).toContain(`id="read-figure-${metric}"`);
});

it("[T.3] one question without an answer is no verdict on its subject, and without a check there is neither a count nor a bar", async () => {
  const one = await mapped(["no"]);
  const single = await map(one.siteId, one.topics);
  expect(conclusion(single)).toBe("The website fully answers 0 of 1 checked customer questions.");
  expect(/data-testid="question-subjects">[^]*?<\/section>/.exec(single)![0]).not.toContain("bg-destructive");
  await db.delete(site);
  const { siteId, topics } = await mapped(["yes"]);
  const none = await map(siteId, topics.slice(1));
  expect(conclusion(none)).toBe(en.map.notHeld);
  expect(none).not.toContain("question-subjects");
  await db.delete(site);
  const fresh = await approved();
  expect(await map(fresh.siteId, topics)).toContain(en.map.later);
});

it("the conclusion and the bars stay above every part, and only the map has the closed block of its numbers", async () => {
  const { siteId } = await mapped(["yes", "no"]);
  const screen = async (part: string) => {
    let drawn: Promise<unknown> | undefined;
    await Questions({ id: siteId, search: { part }, nextStep: null, quietStep: "quiet step", map: (topics, frame) => { drawn = QuestionMap({ id: siteId, topics, search: { part }, frame }); return null; }, startAudit: async () => ({ ok: true }), estimate: null });
    return renderToStaticMarkup(createElement(NextIntlClientProvider, about as unknown as Parameters<typeof NextIntlClientProvider>[0], (await drawn) as never));
  };
  for (const part of ["map", "set", "bank"]) {
    const html = await screen(part);
    expect(conclusion(html), part).toBe("The website fully answers 1 of 2 checked customer questions.");
    expect(html.indexOf("question-subjects"), part).toBeLessThan(html.indexOf("Parts of the page Questions"));
    expect(html.includes('data-testid="question-map"'), part).toBe(part === "map");
    expect(html.includes(en.overview.whereFrom), part).toBe(part === "map");
    expect(html, part).toContain("quiet step");
  }
});
