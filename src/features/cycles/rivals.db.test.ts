import { afterAll, beforeEach, expect, it } from "vitest";
import en from "../../../messages/en.json";
import pl from "../../../messages/pl.json";
import { db } from "@/platform/db/client";
import { type Change, CHANGE_KINDS, CHANGES } from "@/platform/db/rivals";
import { firm, run, site, siteProbe } from "@/platform/db/schema";
import { newSite } from "@/test/sites";
import { comparisonEstimate, possibleReasons } from "./rivals";

beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

const at = (day: number, hour = 6) => new Date(Date.UTC(2026, 8, 1 + day, hour));

it("[J.7] a fall has at most three possible reasons of the 28 days before it, those with a consequence first", async () => {
  const { id: siteId } = await newSite("kowalski.example");
  const [{ id: firmId }] = await db.insert(firm).values({ siteId, name: "Serwis Nowak", host: "nowak.example", reason: "added" }).returning();
  const measured = async (day: number) => (await db.insert(run).values({ siteId, kind: "cycle", status: "done", createdAt: at(day), finishedAt: at(day, 8) }).returning())[0].id;
  const change = (kind: Change["kind"], consequence: Change["consequence"], when: Date | null = null): Change => ({ kind, firmIds: [firmId], at: when?.toISOString() ?? null, url: null, before: null, after: null, consequence });
  const compared = (runId: string, day: number, address: string, changes: Change[]) => db.insert(siteProbe).values({ siteId, runId, ...(address === CHANGES ? { kind: "web" } : { kind: "firm", firmId }), address, at: at(day, 7), facts: { from: at(day - 30).toISOString(), to: at(day, 7).toISOString(), changes } });
  const [early, judged, later] = [await measured(30), await measured(60), await measured(90)];
  // 30 days before the measurement that judges, and 30 after it.
  await compared(early, 30, `${CHANGES} ${firmId}`, [change("title", "topic")]);
  await compared(later, 90, `${CHANGES} ${firmId}`, [change("rebuilt", "topic")]);
  expect(await possibleReasons(siteId, judged, at(30))).toEqual([]);
  await compared(judged, 60, `${CHANGES} ${firmId}`, [change("post", "inform"), change("ads_new", "inform"), change("new_page", "topic"), change("article", "place", at(31))]);
  await compared(judged, 60, CHANGES, [change("reviews", "listing")]);
  const found = await possibleReasons(siteId, judged, at(30));
  // The article is older than 28 days although it was seen now.
  expect(found.map(({ kind }) => kind)).toEqual(["reviews", "new_page", "post"]);
  expect(found[0].firms).toEqual(["Serwis Nowak"]);
  // What was known when the measurement was made that the fall is counted from is no reason of it.
  expect((await possibleReasons(siteId, judged, at(60, 8))).map(({ kind }) => kind)).toEqual([]);
  const { id: other } = await newSite("other.example");
  expect(await possibleReasons(other, judged, at(30))).toEqual([]);
});

it("[J.7] no text about a possible reason says that a competitor caused it, and every kind of change has its words", () => {
  for (const { rounds: { rivals } } of [pl, en]) {
    expect(JSON.stringify(rivals)).not.toMatch(/because|caus|due to|led to|spowodowa|dlatego|ponieważ|przyczyn|\bprzez\b/i);
    expect(Object.keys(rivals.kinds).toSorted()).toEqual([...CHANGE_KINDS].toSorted());
  }
});

it("[J.4] a comparison is estimated by the number of firms: nothing for none, and about 0.32 USD for five", () => {
  expect(comparisonEstimate(0)).toBe(0);
  expect(comparisonEstimate(1)).toBeCloseTo(0.064);
  expect(comparisonEstimate(5)).toBeCloseTo(0.32);
});
