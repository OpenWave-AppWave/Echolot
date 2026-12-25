import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, vi } from "vitest";
import { db } from "@/platform/db/client";
import { bingSource, changeSubmission, indexNow, page, run, runPlan, runStep, siteSource } from "@/platform/db/schema";
import { executeRun } from "@/platform/runs/execute-run";
import { recordSiteChange } from "@/platform/runs/events";
import { encryptSecret } from "@/platform/secrets/secrets";
import { type Behaviour, startFakeBing } from "@/test/bing/server";
import { startFakeIndexNow } from "@/test/indexnow/server";
import { newSite } from "@/test/sites";
import { startFakeWebsite } from "@/test/websites/server";
import { makeKey, switchOn } from "./indexnow";
import { SUBMISSION_STEPS } from "./submissions";

// What the tests of submissions share: invented websites, both fakes and one run of the step.

export const KEY = "invented-bing-key";
export const HOUR = 3_600_000;
export const signal = new AbortController().signal;
/** What the invented websites answer, by address without the scheme. Everything else is missing. */
export const files = new Map<string, { status?: number; text?: string; location?: string }>();

let website: Awaited<ReturnType<typeof startFakeWebsite>>;
export let bing: Awaited<ReturnType<typeof startFakeBing>>;
export let index: Awaited<ReturnType<typeof startFakeIndexNow>>;
beforeAll(async () => {
  [bing, index, website] = await Promise.all([startFakeBing(), startFakeIndexNow(), startFakeWebsite(files)]);
});
beforeEach(() => {
  vi.stubEnv("BING_TEST_URL", bing.url);
  vi.stubEnv("INDEXNOW_TEST_URL", index.url);
  vi.stubEnv("WEBSITES_TEST_URL", website.url);
  bing.control({ reset: true });
  index.control({ reset: true });
  files.clear();
});
afterAll(async () => {
  await Promise.all([bing.close(), index.close(), website.close()]);
  await db.$client.end();
});

export async function newPages(basePath = "") {
  const host = `www.zmiany-${randomBytes(4).toString("hex")}.example`;
  const { id } = await newSite(host.slice(4), { displayUrl: `https://${host}${basePath || "/"}`, basePath, confirmedAt: new Date() });
  const rows = await db.insert(page).values([["/", "home"], ["/oferta", "offer"], ["/cennik", "pricing"]].map(([address, kind]) => ({ siteId: id, address: `${basePath}${address}`, kind: kind as "home", studied: true }))).returning();
  return { id, host, at: (path: string) => `https://${host}${path}`, pageId: Object.fromEntries(rows.map((row) => [row.address, row.id])) };
}
export type Site = Awaited<ReturnType<typeof newPages>>;
export const sitemap = ({ host }: Site, ...paths: string[]) => files.set(`${host}/sitemap.xml`, { text: `<urlset>${paths.map((one) => `<url><loc>https://${host}${one}</loc></url>`).join("")}</urlset>` });
export const setupOf = async (siteId: string) => (await db.select().from(indexNow).where(eq(indexNow.siteId, siteId)))[0];
export async function withFile(site: Site) {
  await makeKey(site.id);
  const { key } = await setupOf(site.id);
  files.set(`${site.host}/${key}.txt`, { text: `${key}\n` });
  return key;
}
export async function withIndexNow() {
  const site = await newPages();
  const key = await withFile(site);
  expect(await switchOn(site.id, signal)).toEqual({ ok: true });
  return { ...site, key };
}
export async function withBing(behaviour: Behaviour = {}) {
  const site = await newPages();
  const siteUrl = site.at("/");
  bing.control({ keys: { [KEY]: [{ url: siteUrl, verified: true }] }, ...behaviour });
  await db.insert(bingSource).values({ siteId: site.id, siteUrl, sealedKey: encryptSecret(KEY, { table: "bing_source", row: site.id, field: "sealed_key", context: [bing.url] }), confirmedAt: new Date(), submitSince: new Date(Date.now() - HOUR) });
  await db.insert(siteSource).values({ siteId: site.id, kind: "bing", state: "connected" });
  return site;
}
export const changed = ({ id, pageId }: Site, address: string, at = new Date()) => db.transaction((tx) => recordSiteChange(tx, { siteId: id, pageId: pageId[address], at, field: "title", before: "a", after: "b", planned: false }));
export async function submit(siteId: string) {
  const [{ id }] = await db.insert(run).values({ siteId, kind: "submission" }).returning();
  await executeRun(id, { submission: SUBMISSION_STEPS }, signal, { tries: 1, firstPauseMs: 1 });
  return (await db.select().from(runStep).where(eq(runStep.runId, id)))[0];
}
export const told = (siteId: string) => db.select().from(changeSubmission).where(eq(changeSubmission.siteId, siteId)).orderBy(changeSubmission.url);
export const sent = () => index.asked.map(({ body }) => (body as { urlList: string[] }).urlList);
export const planOf = async (siteId: string) => (await db.select().from(runPlan).where(and(eq(runPlan.siteId, siteId), eq(runPlan.kind, "submission"))))[0]?.startsAt;
