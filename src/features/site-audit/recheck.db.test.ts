import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { page, run, site, siteProbe, websiteTurn } from "@/platform/db/schema";
import { startFake } from "@/test/dataforseo/server";
import { newMember, newSite } from "@/test/sites";
import { siteAt } from "@/test/websites/websites";
import { recheck } from "./recheck";

const data = await startFake();
vi.stubEnv("WEBSITES_TEST_URL", data.url);
beforeEach(async () => {
  await db.delete(site);
  await db.delete(websiteTurn);
});
afterAll(async () => {
  await data.close();
  await db.delete(site);
  await db.$client.end();
});

const HOST = "kowalski.example";
/** A run that read the home page only, and in whose answers a page stood that nobody studied. */
async function measured(kind: "trial" | "point_zero" = "trial") {
  const { id: siteId } = await newSite(HOST, { confirmedAt: new Date(), confirmedBy: await newMember(), services: ["Naprawa ekspresu"] });
  const [{ id: pageId }] = await db.insert(page).values({ siteId, address: "/", kind: "home", studied: true }).returning();
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind, status: "done" }).returning();
  const about = { siteId, runId, at: new Date() };
  const cited = `https://${HOST}/oferta/naprawa`;
  const wrong = { type: "price", quote: "q", subject: null, known: "250 zł", answers: 1, rawId: null, sentence: "s", named: true };
  await db.insert(siteProbe).values([
    { ...about, kind: "page", address: "/", pageId, statusCode: 200, finalAddress: `https://${HOST}/`, facts: {} },
    { ...about, kind: "cited", address: cited, statusCode: 404, facts: { asked: cited } },
    { ...about, kind: "cited", address: "sitemap", facts: { total: 4, partly: false, cited: 1, isCapped: false, unlisted: [], kinds: {}, named: [{ url: cited, by: ["chatgpt"], answers: 1 }] } },
    { ...about, kind: "content", address: "files", facts: { files: [], documents: [] } },
    { ...about, kind: "content", address: "answers", facts: { valid: 1, read: 1, wrong: 2, ownCited: 1, searched: 1, disagreements: 0, onSite: [{ ...wrong, value: "200 zł", page: `https://${HOST}/` }, { ...wrong, value: "777 zł", page: `https://${HOST}/` }] } },
  ]);
  return { siteId, runId };
}

it("[E.5] looks at a page that only assistants name, and at what they repeat from a page", async () => {
  const { siteId, runId } = await measured();
  const stateOf = async (address: string, code: string) => (await recheck(siteId, { kind: "page", address }))?.checks.find((one) => one.code === code)?.state;
  expect(await stateOf("/oferta/naprawa", "cited_gone")).toBe("good");
  const { pages } = siteAt(HOST)!;
  const { "/oferta/naprawa": gone } = pages;
  delete pages["/oferta/naprawa"];
  expect(await stateOf("/oferta/naprawa", "cited_gone")).toBe("wrong");
  pages["/oferta/naprawa"] = gone;
  expect((await recheck(siteId, { kind: "page", address: "/" }))?.statements).toEqual([{ said: "200 zł / 250 zł", isThere: true }, { said: "777 zł / 250 zł", isThere: false }]);
  expect(await db.$count(siteProbe, and(eq(siteProbe.siteId, siteId), eq(siteProbe.runId, runId)))).toBe(5);
});

it("[E.3] compares with point zero as with a trial", async () => {
  const { siteId } = await measured("point_zero");
  expect(await recheck(siteId, { kind: "robots" })).toMatchObject({ comparedAt: expect.any(Date) });
});

it("[E.5] never opens an address that is not on the site, and says nothing without a measurement", async () => {
  const { siteId } = await measured();
  for (const address of ["https://wzor.example/", "//wzor.example/", "http://127.0.0.1/"]) expect(await recheck(siteId, { kind: "page", address }), address).toBeNull();
  await db.delete(run).where(eq(run.siteId, siteId));
  expect(await recheck(siteId, { kind: "robots" })).toBeNull();
});

it("[E.5] a website that is too slow ends the look in time", async () => {
  const { siteId } = await measured();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());
  expect(await recheck(siteId, { kind: "sitemap" })).toMatchObject({ problem: "timeout", isAnswered: false, checks: [] });
  timeout.mockRestore();
});
