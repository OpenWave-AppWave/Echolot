import { asc, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { auditSteps, contentSteps } from "@/features/site-audit/server";
import { db } from "@/platform/db/client";
import { finding, page, providerError, rawResponse, run, runScore, site, siteProbe, task, taskDecision, websiteTurn } from "@/platform/db/schema";
import { executeRun } from "@/platform/runs/execute-run";
import type { StepDefinition } from "@/platform/runs/steps";
import { FAKE_LOGIN, startFake } from "@/test/dataforseo/server";
import { newMember, newSite } from "@/test/sites";
import { siteAt } from "@/test/websites/websites";
import { check } from "./check";
import { decide } from "./decide";
import { rescore } from "./steps";

const data = await startFake();
for (const [name, value] of Object.entries({ DATAFORSEO_TEST_URL: data.url, WEBSITES_TEST_URL: data.url, DATAFORSEO_LOGIN: FAKE_LOGIN.login, DATAFORSEO_PASSWORD: FAKE_LOGIN.password })) vi.stubEnv(name, value);
/** The invented websites as they were, whatever a test changed in them. */
const WEBSITES = structuredClone(Object.fromEntries(["wpis.example", "zakaz.example", "bezmapy.example", "ogrody.example"].map((host) => [host, siteAt(host)!.pages])));
beforeEach(async () => {
  data.control({ reset: true });
  for (const [host, pages] of Object.entries(WEBSITES)) siteAt(host)!.pages = structuredClone(pages);
  for (const table of [providerError, site, websiteTurn]) await db.delete(table);
});
afterAll(async () => {
  await data.close();
  await db.delete(site);
  await db.$client.end();
});

const deps = { registerOf: async () => ({ isBuilt: false, findings: [] }) };
const nothing = (...keys: string[]) => keys.map((key): StepDefinition => ({ key, units: () => ["none"], run: async () => {} }));
const content = contentSteps([], { wrongStatements: async () => ({ valid: 0, read: 0, wrong: [] }), openDisagreements: async () => 0 }).filter(({ key }) => key === "read_content" || key === "judge_content");
/** A site that was measured, with the tasks that came of it. */
async function measured(host: string, platform: "wordpress" | null = null, addresses = Object.keys(siteAt(host)!.pages)) {
  const by = await newMember();
  const { id: siteId } = await newSite(host, { platform, locationCode: 2616, confirmedAt: new Date(), confirmedBy: by, services: ["Projekt ogrodu", "Nasadzenia"] });
  await db.insert(page).values(addresses.map((address) => ({ siteId, address, kind: address === "/" ? ("home" as const) : ("offer" as const), studied: true })));
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "point_zero" }).returning();
  await executeRun(runId, { point_zero: [...auditSteps([]), ...nothing("visit_cited", "snapshot_firms", "propose_cards", "find_answers", "measure_pages", "take_pictures", "crawl_site"), ...content] }, new AbortController().signal, { tries: 2, firstPauseMs: 1 });
  await rescore(siteId, deps);
  return { siteId, runId, by };
}
const taskOf = async (matter: string, place?: string) => (await db.select().from(task).where(eq(task.matter, matter))).find((one) => place === undefined || one.place === place)!;
const decisions = (taskId: string) => db.select().from(taskDecision).where(eq(taskDecision.taskId, taskId)).orderBy(asc(taskDecision.at));
const look = async (siteId: string, by: string, taskId: string) => check(siteId, by, { taskId, seen: (await decisions(taskId)).at(-1)?.id ?? null });
const checked = async (...asked: Parameters<typeof look>) => {
  const result = await look(...asked);
  if (!result.ok) throw new Error(result.error);
  return result.checked;
};
const stored = async (runId: string) => JSON.stringify([await db.select().from(siteProbe).where(eq(siteProbe.runId, runId)).orderBy(asc(siteProbe.id)), await db.select().from(finding).where(eq(finding.runId, runId)).orderBy(asc(finding.id)), await db.select().from(runScore).where(eq(runScore.runId, runId))]);

describe("[E.5] done, check it", () => {
  it("says what is still there, then sees the change on each page, and leaves the measured run as it was", async () => {
    const { siteId, runId, by } = await measured("wpis.example", "wordpress");
    const { id } = await taskOf("noindex");
    const before = await stored(runId);
    const raws = await db.$count(rawResponse, eq(rawResponse.siteId, siteId));
    expect(await checked(siteId, by, id)).toMatchObject({ outcome: "still", isDone: false, asked: "https://wpis.example/", status: 200, still: expect.arrayContaining([expect.objectContaining({ code: "noindex", address: "/" })]) });
    expect(await db.$count(rawResponse, eq(rawResponse.siteId, siteId))).toBe(raws + 1);

    const { pages } = siteAt("wpis.example")!;
    delete pages["/"].head;
    expect(await checked(siteId, by, id)).toMatchObject({ outcome: "seen", isDone: false, left: ["/oferta/masaz"] });
    expect(await taskOf("noindex")).toMatchObject({ state: "open" });
    delete pages["/oferta/masaz"].head;
    expect(await checked(siteId, by, id)).toMatchObject({ outcome: "seen", isDone: true, left: [], asked: "https://wpis.example/oferta/masaz" });
    expect(await taskOf("noindex")).toMatchObject({ state: "done", doneHow: "seen", doneAt: expect.any(Date) });
    const rows = await decisions(id);
    expect(rows.map(({ kind, by: who }) => [kind, who])).toEqual(Array(3).fill(["checked", by]));
    for (const { rawResponseId } of rows) expect(await db.$count(rawResponse, eq(rawResponse.id, rawResponseId!))).toBe(1);
    expect(await stored(runId)).toBe(before);
    // The run that saw the flaw is older than the change.
    await rescore(siteId, deps);
    expect(await taskOf("noindex")).toMatchObject({ state: "done" });
  });

  it("cannot check a page that does not open or refuses us, and says why", async () => {
    const { siteId, by } = await measured("wpis.example", "wordpress");
    const { id } = await taskOf("noindex");
    siteAt("wpis.example")!.pages["/"] = { title: "x", lines: ["x"], status: 503 };
    expect(await checked(siteId, by, id)).toMatchObject({ outcome: "unread", why: "page_broken", status: 503, good: [] });
    siteAt("wpis.example")!.challenge = true;
    expect(await checked(siteId, by, id)).toMatchObject({ outcome: "unread", why: "reader_refused" });
    delete siteAt("wpis.example")!.challenge;
    siteAt("wpis.example")!.pages["/"] = { title: "x", lines: [], to: "/oferta/masaz" };
    expect(await checked(siteId, by, id)).toMatchObject({ outcome: "unread", why: "page_moved" });
    vi.stubEnv("WEBSITES_TEST_URL", "http://127.0.0.1:9");
    expect(await checked(siteId, by, id)).toMatchObject({ outcome: "unread", why: "connection_refused", status: null });
    vi.stubEnv("WEBSITES_TEST_URL", data.url);
    expect(await taskOf("noindex")).toMatchObject({ state: "open" });
  });

  it("reads robots.txt, the sitemap, or the home page as the bots do", async () => {
    const zakaz = await measured("zakaz.example");
    const closed = await taskOf("robots");
    expect(await checked(zakaz.siteId, zakaz.by, closed.id)).toMatchObject({ outcome: "still", asked: "https://zakaz.example/robots.txt", still: [{ code: "robots_blocks_bot", details: { bots: ["GPTBot"] } }] });
    const { robots } = siteAt("zakaz.example")!;
    siteAt("zakaz.example")!.robots = "";
    expect(await checked(zakaz.siteId, zakaz.by, closed.id)).toMatchObject({ outcome: "seen", isDone: true });
    siteAt("zakaz.example")!.robots = robots;

    const zapora = await measured("zapora.example");
    const refused = await taskOf("bot_access");
    expect(await checked(zapora.siteId, zapora.by, refused.id)).toMatchObject({ outcome: "still", still: [{ code: "bot_refused", details: { bots: ["GPTBot", "ClaudeBot"] } }] });
    const { refuses } = siteAt("zapora.example")!;
    delete siteAt("zapora.example")!.refuses;
    const now = await checked(zapora.siteId, zapora.by, refused.id);
    siteAt("zapora.example")!.refuses = refuses;
    // The provider's address was refused as well, and only a measurement asks from there.
    expect(now).toMatchObject({ outcome: "unread", why: "shows_later", isDone: false });
    await db.update(siteProbe).set({ facts: { seen: "no_block_seen" } }).where(eq(siteProbe.kind, "second_place"));
    delete siteAt("zapora.example")!.refuses;
    expect(await checked(zapora.siteId, zapora.by, refused.id)).toMatchObject({ outcome: "seen", isDone: true });
    siteAt("zapora.example")!.refuses = refuses;

    const bezmapy = await measured("bezmapy.example");
    const map = await taskOf("sitemap");
    expect(await checked(bezmapy.siteId, bezmapy.by, map.id)).toMatchObject({ outcome: "still", status: 404, still: [{ code: "sitemap_missing" }] });
    siteAt("bezmapy.example")!.sitemap = ["/", "/shop/spade", "/about"];
    expect(await checked(bezmapy.siteId, bezmapy.by, map.id)).toMatchObject({ outcome: "seen", isDone: true, asked: "https://bezmapy.example/sitemap.xml" });
    delete siteAt("bezmapy.example")!.sitemap;
  });

  it("holds a price in the data against the page as it is now", async () => {
    const { siteId, by } = await measured("ogrody.example", null, ["/", "/oferta/projekt", "/oferta/nasadzenia"]);
    const price = await taskOf("price_truth");
    expect(price.place).toBe("Projekt ogrodu");
    expect(await checked(siteId, by, price.id)).toMatchObject({ outcome: "still", asked: "https://ogrody.example/oferta/projekt", still: [{ code: "price_in_data" }] });
    const { pages } = siteAt("ogrody.example")!;
    (pages["/oferta/projekt"].data as { offers: { price: string } }).offers.price = "1500";
    expect(await checked(siteId, by, price.id)).toMatchObject({ outcome: "seen", isDone: true });

    const outline = await taskOf("outline", "/oferta/nasadzenia");
    expect(await checked(siteId, by, outline.id)).toMatchObject({ outcome: "still" });
    pages["/oferta/nasadzenia"].body = pages["/oferta/nasadzenia"].body!.replace("<h4>", "<h2>").replace("</h4>", "</h2>").replace(/^(.*)$/, "<main>$1</main>");
    expect(await checked(siteId, by, outline.id)).toMatchObject({ outcome: "seen", isDone: true });
  });

  it("a title is held against those of the other pages", async () => {
    const { pages } = siteAt("wpis.example")!;
    pages["/oferta/masaz"].title = pages["/"].title;
    const { siteId, by } = await measured("wpis.example");
    const { id } = await taskOf("title", "/oferta/masaz");
    expect(await checked(siteId, by, id)).toMatchObject({ outcome: "still", still: [{ code: "title" }] });
    pages["/oferta/masaz"].title = "Masaż pleców";
    expect(await checked(siteId, by, id)).toMatchObject({ outcome: "seen", isDone: true });
  });

  it("does not look for somebody who saw an older state, at another site's task, or at what it cannot see", async () => {
    const { siteId, by } = await measured("zakaz.example");
    const { id } = await taskOf("robots");
    expect(await check(crypto.randomUUID(), by, { taskId: id, seen: null })).toEqual({ ok: false, error: "task_gone" });
    // Two at once: one is stored, and the other is told.
    const both = await Promise.all([1, 2].map(() => check(siteId, by, { taskId: id, seen: null })));
    expect(both.filter(({ ok }) => ok)).toHaveLength(1);
    expect(both.find(({ ok }) => !ok)).toEqual({ ok: false, error: "task_changed" });
    expect(await check(siteId, by, { taskId: id, seen: null })).toEqual({ ok: false, error: "task_changed" });
    await db.update(task).set({ reasons: [{ code: "reviews_below_median", stage: 2, details: {}, evidence: "confirmed", tool: "t", measuredAt: new Date().toISOString(), rawResponseId: null }] }).where(eq(task.id, id));
    expect(await look(siteId, by, id)).toEqual({ ok: false, error: "task_not_visible" });
    expect(await decide(siteId, by, { what: "done", taskId: id, seen: (await decisions(id)).at(-1)!.id })).toEqual({ ok: true });
  });
});
