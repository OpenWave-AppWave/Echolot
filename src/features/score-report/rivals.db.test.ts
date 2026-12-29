import { eq } from "drizzle-orm";
import { createFormatter, createTranslator } from "next-intl";
import { afterAll, beforeEach, expect, it } from "vitest";
import { db } from "@/platform/db/client";
import { type AcrossChanges, type Change, CHANGES, type FirmChanges } from "@/platform/db/rivals";
import { firm, run, site, siteProbe, task, topic } from "@/platform/db/schema";
import { newSite } from "@/test/sites";
import pl from "../../../messages/pl.json";
import { contentFor } from "./brief/read";
import { proposalsOf } from "./proposals";
import { rivalReasons, rivalsKnown, rivalTasks } from "./rivals";
import { guideOf, markdownOf, messageOf, type Words } from "./ui/guide-text";

beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

it("[J.6] what a person copies from a task, the message and the content brief, holds no sentence, address or number of a competitor", async () => {
  const { id: siteId } = await newSite("example.com", { services: ["Naprawa ekspresu"] });
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "cycle", status: "done" }).returning();
  const [{ id: firmId }] = await db.insert(firm).values({ siteId, name: "Rywal Kawa", host: "rywal.example", reason: "seen" }).returning();
  const [{ id: topicId }] = await db.insert(topic).values({ siteId, question: "Ile kosztuje naprawa ekspresu?", key: "k", subject: "price", source: "phrase", sourceText: "naprawa ekspresu", scope: "service" }).returning();
  const change = (more: Partial<Change>): Change => ({ kind: "new_page", firmIds: [firmId], at: null, url: "https://rywal.example/sekretny-sposob-rywala", before: null, after: "Zaczarowany ocet rywala", consequence: "topic", topicId, ...more });
  const to = new Date(Date.now() - 1000).toISOString();
  const changes = [change({}), change({ kind: "price", after: "43177 pln", consequence: "our_page" })];
  await db.insert(siteProbe).values([
    { siteId, runId, at: new Date(), kind: "firm", firmId, address: `${CHANGES} ${firmId}`, facts: { from: null, to, parts: [], changes } satisfies FirmChanges },
    { siteId, runId, at: new Date(), kind: "web", address: CHANGES, facts: { from: null, to, have: { [topicId]: { price: false, term: null } }, reviews: "unknown", reviewsOf: 0, changes: [] } satisfies AcrossChanges },
  ]);
  const rivals = rivalReasons(await rivalsKnown(siteId, new Date()), new Map([[topicId, { question: "Ile kosztuje naprawa ekspresu?", state: "no" }]]));
  await db.insert(task).values(proposalsOf({ findings: [], symptoms: [], topics: [], rivals }, { host: "example.com", services: [], pageIds: new Map(), at: new Date() }).map((one) => ({ ...one, siteId })));
  const [stored, ...more] = await db.select().from(task).where(eq(task.siteId, siteId));
  expect(more).toEqual([]);
  expect(stored.reasons.map(({ code }) => code)).toEqual(["rival_text", "rival_price"]);
  // The page of competitors, which shows the change with its address, leads to this task.
  const taskOf = await rivalTasks(siteId);
  expect(changes.map((one) => taskOf(one)?.id)).toEqual([stored.id, stored.id]);

  const words = { t: createTranslator({ locale: "pl", messages: pl }), format: createFormatter({ locale: "pl", timeZone: "UTC" }), timeZone: "UTC", language: "pl", locale: "pl" } as unknown as Words & Parameters<typeof contentFor>[3];
  const register = { isBuilt: false, facts: [], findings: [], questions: [] };
  const content = await contentFor(siteId, stored, { registerOf: async () => register, contradictions: () => [] } as unknown as Parameters<typeof contentFor>[2], words);
  expect(content?.question).toBe("Ile kosztuje naprawa ekspresu?");
  const guide = guideOf({ task: stored, site: { host: "example.com", basePath: "", platform: null, language: "pl", timeZone: "UTC" }, facts: [] }, words);
  // An id may hold any digits by chance.
  const copied = JSON.stringify([stored, content, messageOf(guide, "example.com", [], words.t), markdownOf(guide, "example.com", words.t)]).replace(/[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}/g, "");
  for (const theirs of ["Zaczarowany", "sekretny-sposob", "43177", "rywal.example", "Rywal Kawa"]) expect(copied.includes(theirs), theirs).toBe(false);
});
