import { randomUUID } from "node:crypto";
import { db } from "@/platform/db/client";
import { question, site, topic, user } from "@/platform/db/schema";

/** Where it is noon now: a day of the site that ends during a test would make a fresh answer an old one. At midnight it is eleven there, so that noon in UTC is on the same day everywhere. */
function noonZone() {
  const ahead = Math.min(11, 12 - new Date().getUTCHours());
  return ahead === 0 ? "UTC" : `Etc/GMT${ahead > 0 ? "-" : "+"}${Math.abs(ahead)}`;
}

/** A site of a test under a host of its own. */
export async function newSite(host: string, values: Partial<typeof site.$inferInsert> = {}) {
  const [row] = await db.insert(site).values({ host, displayUrl: `https://${host}`, brand: "Example", country: "PL", language: "pl", timeZone: noonZone(), ...values }).returning();
  return row;
}

export async function newMember() {
  const id = randomUUID();
  await db.insert(user).values({ id, name: "Ola", email: `${id}@example.com`, role: "member" });
  return id;
}

/** A row of a question set with the topic it stands on. */
export async function asked(siteId: string, questionSetId: string, position: number, text: string): Promise<typeof question.$inferInsert> {
  const [{ id: topicId }] = await db.insert(topic).values({ siteId, question: text, key: text, subject: "other", source: "phrase", sourceText: text, scope: "service" }).returning();
  return { questionSetId, topicId, position, text, basket: "informational", source: "phrase", sourceText: text };
}
