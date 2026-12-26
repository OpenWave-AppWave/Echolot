import { eq } from "drizzle-orm";
import type { AnswerBasis, Platform } from "@/platform/db/answer-kinds";
import { db } from "@/platform/db/client";
import { answer, answerSource, fact, firm, page, pageReading, question, questionSet, run, type RunKind } from "@/platform/db/schema";
import { asked, newMember, newSite } from "./sites";

type Given = { platform?: Platform; repetition?: number; basket?: 0 | 1; basis?: AnswerBasis; text: string; sources?: { url: string; title?: string; cited?: boolean }[] };
/** A recognised site with a run whose answers are given word for word. */
export async function answered(given: Given[], { kind = "trial" as RunKind, rivals = ["Serwis Nowak"] } = {}) {
  const memberId = await newMember();
  const { id: siteId } = await newSite("kowalski.example", { brand: "Serwis Kowalski", city: "Kraków", services: ["Naprawa ekspresu", "Przegląd ekspresu"], confirmedAt: new Date(), confirmedBy: memberId });
  const [recognition] = await db.insert(run).values({ siteId, kind: "recognition", status: "done" }).returning();
  const [prices] = await db.insert(page).values({ siteId, address: "/cennik", kind: "pricing", studied: true }).returning();
  const [read] = await db.insert(pageReading).values({ siteId, runId: recognition.id, pageId: prices.id, address: "/cennik", how: "plain", words: 60, at: new Date() }).returning();
  const [price] = await db.insert(fact).values({ siteId, type: "price", subject: "Naprawa ekspresu", value: "od 250 zł brutto", quote: "Naprawa ekspresu od 250 zł brutto.", source: "site", pageId: prices.id, pageReadingId: read.id }).returning();
  if (rivals.length) await db.insert(firm).values(rivals.map((name) => ({ siteId, name, host: `${name.toLowerCase().replace(" ", "-")}.example`, reason: "seen" })));
  const [set] = await db.insert(questionSet).values({ siteId, version: 1 }).returning();
  const questions: (typeof question.$inferSelect)[] = [];
  for (const [i, basket] of (["brand", "buying"] as const).entries()) questions.push((await db.insert(question).values({ ...(await asked(siteId, set.id, i + 1, `Pytanie numer ${i + 1}?`)), basket }).returning())[0]);
  await db.update(questionSet).set({ approvedAt: new Date(), approvedBy: memberId }).where(eq(questionSet.id, set.id));
  const measure = async (these: Given[]) => {
    const [{ id: runId }] = await db.insert(run).values({ siteId, kind, status: "done", questionSetId: set.id }).returning();
    const ids: string[] = [];
    for (const { platform = "chatgpt", repetition = 1, basket = 1, basis = "searched", text, sources = [] } of these) {
      const [{ id }] = await db.insert(answer).values({ siteId, runId, questionId: questions[basket].id, platform, origin: "app", repetition, attempt: 1, state: "valid", basis, text, language: "pl", answeredAt: new Date() }).returning();
      if (sources.length) await db.insert(answerSource).values(sources.map(({ url, title = null, cited = true }, i) => ({ answerId: id, position: i + 1, url, host: new URL(url).host.replace("www.", ""), title, cited })));
      ids.push(id);
    }
    return { runId, ids };
  };
  return { siteId, memberId, priceId: price.id, pageId: prices.id, measure, ...(await measure(given)) };
}
