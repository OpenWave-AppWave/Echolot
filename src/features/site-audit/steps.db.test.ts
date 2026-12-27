import { and, asc, eq, isNotNull } from "drizzle-orm";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { botHit, finding, logDay, page, providerCall, providerError, rawResponse, run, runEvent, runResult, runStep, site, siteChange, siteProbe, websiteTurn } from "@/platform/db/schema";
import { pauseProvider } from "@/platform/providers/errors";
import { lastLook } from "@/platform/runs/flow-data";
import { executeRun } from "@/platform/runs/execute-run";
import { FAKE_LOGIN, startFake } from "@/test/dataforseo/server";
import { newSite } from "@/test/sites";
import { siteAt } from "@/test/websites/websites";
import { checksOf, verdictOf } from "./checks";
import { materialOf } from "./material";
import { auditSteps, LOOK } from "./steps";

const data = await startFake();
vi.stubEnv("DATAFORSEO_TEST_URL", data.url);
vi.stubEnv("WEBSITES_TEST_URL", data.url);
vi.stubEnv("DATAFORSEO_LOGIN", FAKE_LOGIN.login);
vi.stubEnv("DATAFORSEO_PASSWORD", FAKE_LOGIN.password);
beforeEach(async () => {
  data.control({ reset: true });
  await db.delete(providerError);
  await db.delete(site);
  await db.delete(websiteTurn);
});
afterAll(async () => {
  await data.close();
  await db.$client.end();
});

/** A confirmed site with every page of its invented website studied. */
async function known(host: string, platform: "nextjs" | "wordpress" | null = null) {
  const { id: siteId } = await newSite(host, { platform, country: "PL", language: "pl", locationCode: 2616 });
  const kinds = { "/": "home" } as Record<string, "home">;
  const addresses = Object.keys(siteAt(host)?.pages ?? { "/": 1 });
  await db.insert(page).values(addresses.map((address) => ({ siteId, address, kind: kinds[address] ?? ("offer" as const), studied: true })));
  return siteId;
}
async function measured(siteId: string, kind: "trial" | "drift" = "trial", signal = new AbortController().signal) {
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind }).returning();
  await go(runId, signal);
  return runId;
}
const go = (runId: string, signal = new AbortController().signal) => executeRun(runId, { trial: auditSteps([]), drift: [LOOK] }, signal, { tries: 2, firstPauseMs: 1 });
const stepsOf = async (runId: string) => Object.fromEntries((await db.select().from(runStep).where(eq(runStep.runId, runId)).orderBy(asc(runStep.position))).map(({ key, status, errorCode }) => [key, errorCode ? `${status} ${errorCode}` : status]));
const findingsOf = async (runId: string) => (await db.select().from(finding).where(eq(finding.runId, runId)).orderBy(asc(finding.code)));
const codes = async (runId: string, evidence: "confirmed" | "hypothesis" = "confirmed") => (await findingsOf(runId)).filter((one) => one.evidence === evidence).map(({ code }) => code);
const verdict = async (siteId: string, runId: string) => {
  const { material } = (await materialOf(siteId, runId))!;
  return verdictOf(material, checksOf(material));
};
const changesOf = (siteId: string) => db.select({ field: siteChange.field, before: siteChange.before, after: siteChange.after, planned: siteChange.planned }).from(siteChange).where(eq(siteChange.siteId, siteId)).orderBy(asc(siteChange.field));

describe("[W2.1] [W2.3] [W2.7] the invented websites give what is known about them", () => {
  it("a website that lets everybody in works, and only the logs and nobody else could prove more", async () => {
    const siteId = await known("wzor.example");
    const runId = await measured(siteId);
    expect(await stepsOf(runId)).toEqual({ probe_site: "done", render_pages: "done", judge_access: "done" });
    const { material } = (await materialOf(siteId, runId))!;
    expect(checksOf(material).filter(({ state }) => state === "unknown" || state === "wrong" || state === "maybe")).toEqual([]);
    expect(await verdict(siteId, runId)).toEqual({ verdict: "works", first: null });
    expect((await findingsOf(runId)).map(({ code, evidence, missingAccess, receiver }) => [code, evidence, missingAccess, receiver])).toEqual([["real_bot_access", "needs_access", "logs", "report"]]);
    // Each request is there with what came back, and each name was used.
    const probes = await db.select().from(siteProbe).where(eq(siteProbe.runId, runId));
    expect(probes.filter(({ rawResponseId }) => !rawResponseId)).toEqual([]);
    expect(new Set(probes.filter(({ kind }) => kind === "page").map(({ agent }) => agent)).size).toBe(11);
    expect(probes.find(({ kind }) => kind === "second_place")).toMatchObject({ agent: "GPTBot", facts: { seen: "no_block_seen" } });
  });
  it.each([
    ["aplikacja.example", null, "gap", "page_empty", ["canonical", "canonical_differs", "description", "page_empty", "title"]],
    ["zakaz.example", null, "partial", "robots_blocks_bot", ["robots_blocks_bot"]],
    ["zapora.example", null, "partial", "bot_refused", ["bot_refused"]],
    ["wpis.example", "wordpress", "gap", "noindex", ["noindex", "wp_noindex_everywhere", "wp_sitemap_noise"]],
    ["strumien.example", "nextjs", "works", null, []],
    ["bezmapy.example", null, "partial", "no_https", ["canonical", "description", "no_https", "sitemap_missing", "two_addresses"]],
  ] as const)("%s", async (host, platform, word, first, expected) => {
    const siteId = await known(host, platform);
    const runId = await measured(siteId);
    expect(await codes(runId)).toEqual(expected);
    expect(await verdict(siteId, runId)).toEqual({ verdict: word, first });
    for (const one of (await findingsOf(runId)).filter(({ evidence }) => evidence === "confirmed")) {
      expect(one).toMatchObject({ stage: 3, receiver: "task", tool: expect.any(String) });
      expect(await db.$count(rawResponse, eq(rawResponse.id, one.rawResponseId!))).toBe(1);
    }
  });
  it("[W2.5] an index that names a file twice is read once", async () => {
    const runId = await measured(await known("wpis.example", "wordpress"));
    expect((await db.select({ address: siteProbe.address }).from(siteProbe).where(and(eq(siteProbe.runId, runId), eq(siteProbe.kind, "sitemap"))).orderBy(asc(siteProbe.at))).map(({ address }) => address)).toEqual(["sitemap", "https://wpis.example/page-sitemap.xml"]);
    expect((await stepsOf(runId)).probe_site).toBe("done");
  });
  it("[W2.7] the evidence names the address that was asked, and where it led", async () => {
    const siteId = await known("bezmapy.example");
    const runId = await measured(siteId);
    const { material, proofs } = (await materialOf(siteId, runId))!;
    expect(proofs.get(material.missing!.rawId!)!.parameters).toMatchObject({ url: `https://bezmapy.example/echolot-${runId.slice(0, 8)}`, status: 404, how: "missing" });
    expect(proofs.get(material.http!.rawId!)!.parameters).toMatchObject({ url: "http://bezmapy.example", hops: [] });
  });
  it("[W2.1] the files are kept with their size and type, and both ways of asking for Markdown", async () => {
    const runId = await measured(await known("wzor.example"));
    const probes = await db.select().from(siteProbe).where(eq(siteProbe.runId, runId));
    expect(probes.find(({ address }) => address === "/robots.txt")).toMatchObject({ statusCode: 200, facts: { bytes: expect.any(Number), headers: { "content-type": "text/plain" }, asked: "https://wzor.example/robots.txt" } });
    expect(probes.filter(({ address }) => address.startsWith("/llms")).map(({ statusCode }) => statusCode)).toEqual([404, 404]);
    expect(probes.filter(({ kind }) => kind === "markdown" || kind === "accept").map(({ kind, statusCode }) => `${kind} ${statusCode}`).sort()).toEqual(["accept 200", "accept 200", "markdown 404", "markdown 404"]);
  });
  it("[P.3] a title that comes in the body for GPTBot only is a guess", async () => {
    const runId = await measured(await known("strumien.example", "nextjs"));
    expect(await codes(runId, "hypothesis")).toEqual(["next_metadata_in_body"]);
  });
  it("[F8.2] the panel of Cloudflare needs access", async () => {
    const runId = await measured(await known("zapora.example"));
    expect((await findingsOf(runId)).find(({ code }) => code === "cloudflare_training")).toMatchObject({ evidence: "needs_access", missingAccess: "cloudflare" });
  });
  it("one that refuses everybody needs access, and one that is not there is not judged", async () => {
    const closed = await known("brama.example");
    expect((await verdict(closed, await measured(closed))).verdict).toBe("needs_access");
    vi.stubEnv("WEBSITES_TEST_URL", "http://127.0.0.1:9");
    const gone = await known("nowhere.example");
    const runId = await measured(gone);
    vi.stubEnv("WEBSITES_TEST_URL", data.url);
    expect(await verdict(gone, runId)).toEqual({ verdict: null, first: null });
    expect(await codes(runId)).toEqual([]);
    // It was asked once and not forty times.
    expect(await db.$count(siteProbe, and(eq(siteProbe.runId, runId), eq(siteProbe.problem, "connection_refused")))).toBe(1);
  });
});

describe("[W2.6] [F8.2] stage 3 reads what real bots got", () => {
  const HOUR = 3_600_000;
  const visit = (siteId: string, hash: string, hoursAgo: number, status: number | null, more: Partial<typeof botHit.$inferInsert> = {}): typeof botHit.$inferInsert => ({ siteId, hash, at: new Date(Date.now() - hoursAgo * HOUR), host: "wzor.example", bot: "OAI-SearchBot", kind: "page", method: "GET", path: "/", status, userAgent: "x", source: "upload", verdict: "verified", ...more });
  const withLogs = async (rows: (siteId: string) => (typeof botHit.$inferInsert)[]) => {
    const siteId = await known("wzor.example");
    await db.insert(logDay).values({ siteId, day: new Date().toISOString().slice(0, 10), receivedAt: new Date() });
    await db.insert(botHit).values(rows(siteId));
    return { siteId, runId: await measured(siteId) };
  };
  it("two refusals in a row are a confirmed finding with the requests it stands on", async () => {
    const { siteId, runId } = await withLogs((id) => [visit(id, "a", 9, 200), visit(id, "b", 5, 403), visit(id, "c", 2, 429, { host: null }), visit(id, "d", 1, 499), visit(id, "e", 1, null), visit(id, "f", 1, 200, { verdict: "unverified" }), visit(id, "g", 1, 200, { host: "inna.example" }), visit(id, "h", 1, 200, { kind: "robots" }), visit(id, "i", 24 * 30, 403)]);
    expect(await verdict(siteId, runId)).toEqual({ verdict: "partial", first: "real_bot_access" });
    const [one, ...others] = await findingsOf(runId);
    expect(others).toEqual([]);
    expect(one).toMatchObject({ code: "real_bot_access", evidence: "confirmed", receiver: "task", tool: "server_logs", details: { bots: ["OAI-SearchBot"], refused: 2, requests: 3 } });
    const [raw] = await db.select().from(rawResponse).where(eq(rawResponse.id, one.rawResponseId!));
    const kept = JSON.parse(gunzipSync(raw.body).toString()) as { rows: { status: number; at: string }[] };
    expect(kept.rows.map(({ status }) => status)).toEqual([429, 403, 200]);
    expect(one.measuredAt!.toISOString()).toBe(kept.rows[0].at);
    // The screen names the same stored answer.
    const { material, proofs } = (await materialOf(siteId, runId))!;
    expect(proofs.get(checksOf(material).find(({ code }) => code === "real_bot_access")!.rawId!)).toMatchObject({ tool: "server_logs" });
  });
  it("a page that a bot got since is no refusal, and one refusal alone is none", async () => {
    const { siteId, runId } = await withLogs((id) => [visit(id, "a", 5, 403), visit(id, "b", 2, 403), visit(id, "c", 1, 304), visit(id, "d", 1, 403, { bot: "bingbot" })]);
    expect(await verdict(siteId, runId)).toEqual({ verdict: "works", first: null });
    expect(await findingsOf(runId)).toEqual([]);
    expect((await materialOf(siteId, runId))!.material.visits!.map(({ bot, requests, refused, opened, isKeptOut }) => [bot, requests, refused, opened, isKeptOut]).sort()).toEqual([["OAI-SearchBot", 3, 2, 1, false], ["bingbot", 1, 1, 0, false]]);
  });
  it("[W2.6] [F8.2] a page closed to everybody refuses no bot, and one that a bot got before does", async () => {
    const closed = await withLogs((id) => [visit(id, "a", 9, 200), visit(id, "b", 8, 200), visit(id, "c", 2, 403, { path: "/wp-admin/" }), visit(id, "d", 1, 401, { path: "/konto" })]);
    expect(await verdict(closed.siteId, closed.runId)).toEqual({ verdict: "works", first: null });
    expect(await findingsOf(closed.runId)).toEqual([]);
    // The run did not open this page: another bot getting it says that it is public.
    await db.delete(site);
    const shut = await withLogs((id) => [visit(id, "a", 9, 200, { bot: "Googlebot", path: "/blog/wpis" }), visit(id, "b", 2, 403, { path: "/blog/wpis/" }), visit(id, "c", 1, 403, { path: "/blog/wpis?utm_source=x" })]);
    expect(await verdict(shut.siteId, shut.runId)).toEqual({ verdict: "partial", first: "real_bot_access" });
  });
  it("[W2.6] logs that come after a run do not change what it found", async () => {
    // Received well before the run: the clock of a local database may step back a little.
    const { siteId, runId } = await withLogs((id) => [visit(id, "a", 9, 200, { receivedAt: new Date(Date.now() - HOUR) })]);
    await db.insert(botHit).values([visit(siteId, "b", 5, 403, { receivedAt: new Date(Date.now() + HOUR) }), visit(siteId, "c", 2, 403, { receivedAt: new Date(Date.now() + HOUR) })]);
    expect(await verdict(siteId, runId)).toEqual({ verdict: "works", first: null });
    expect((await materialOf(siteId, runId))!.material.visits!.map(({ requests, refused }) => [requests, refused])).toEqual([[1, 0]]);
  });
});

it("goes on after a restart without asking again", async () => {
  const siteId = await known("wzor.example");
  const stop = new AbortController();
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "trial" }).returning();
  const first = go(runId, stop.signal).catch(() => {});
  await vi.waitFor(async () => expect(await db.$count(siteProbe, eq(siteProbe.runId, runId))).toBeGreaterThan(5), { timeout: 10_000 });
  stop.abort(new Error("stopped"));
  await first;
  const before = await db.select().from(siteProbe).where(eq(siteProbe.runId, runId));
  await go(runId);
  expect(await stepsOf(runId)).toEqual({ probe_site: "done", render_pages: "done", judge_access: "done" });
  const after = await db.select().from(siteProbe).where(eq(siteProbe.runId, runId));
  expect(after.filter(({ id }) => before.some((one) => one.id === id))).toHaveLength(before.length);
  const [step] = await db.select().from(runStep).where(and(eq(runStep.runId, runId), eq(runStep.key, "probe_site")));
  expect([step.done, await db.$count(runResult, eq(runResult.runStepId, step.id))]).toEqual([step.total, step.total]);
});

it("a paused provider keeps the verdict waiting, and what the website said itself is there", async () => {
  await pauseProvider("dataforseo", "no_balance");
  const siteId = await known("zakaz.example");
  const runId = await measured(siteId);
  expect(await stepsOf(runId)).toEqual({ probe_site: "done", render_pages: "waiting no_balance", judge_access: "queued" });
  expect((await verdict(siteId, runId)).first).toBe("robots_blocks_bot");
  expect(await db.$count(providerCall, eq(providerCall.siteId, siteId))).toBe(0);
});

describe("[S.8] a look", () => {
  it("costs nothing, says nothing when nothing changed, and records what did", async () => {
    const siteId = await known("wzor.example");
    const raws = () => db.$count(rawResponse, eq(rawResponse.siteId, siteId));
    await measured(siteId, "drift");
    expect([await changesOf(siteId), await raws(), await db.$count(providerCall, eq(providerCall.siteId, siteId))]).toEqual([[], 2, 0]);
    // The first look had nothing to compare with.
    expect(await lastLook(siteId)).toMatchObject({ changes: 0, pages: 2, closed: 0, compared: false });
    await measured(siteId, "drift");
    expect(await lastLook(siteId)).toMatchObject({ changes: 0, closed: 0, compared: true });
    expect([await changesOf(siteId), await raws()]).toEqual([[], 2]);
    const offer = siteAt("wzor.example")!.pages["/oferta/stoly"];
    const { title, lines } = { ...offer };
    Object.assign(offer, { title: "Stoły z dębu", lines: [lines[0], "Stół z dębu od 3 900 zł brutto.", lines[2]] });
    const runId = await measured(siteId, "drift");
    await measured(siteId, "drift");
    Object.assign(offer, { title, lines });
    expect(await changesOf(siteId)).toEqual([
      { field: "description", before: "Stół z dębu od 3 200 zł brutto.", after: "Stół z dębu od 3 900 zł brutto.", planned: false },
      { field: "price", before: "3200 pln", after: "3900 pln", planned: false },
      { field: "title", before: "Stoły na wymiar", after: "Stoły z dębu", planned: false },
    ]);
    expect(await db.$count(runEvent, and(eq(runEvent.runId, runId), eq(runEvent.type, "site_changed")))).toBe(3);
    expect(await findingsOf(runId)).toEqual([]);
    // The answer that shows the change is kept, and only that one.
    expect(await raws()).toBe(3);
    expect(await db.$count(siteProbe, and(eq(siteProbe.runId, runId), isNotNull(siteProbe.rawResponseId)))).toBe(1);
  });
  it("text that is another one at every visit keeps no answer", async () => {
    const siteId = await known("wzor.example");
    await measured(siteId, "drift");
    const offer = siteAt("wzor.example")!.pages["/oferta/stoly"];
    const { lines } = offer;
    offer.lines = [...lines, "Dziś jest piątek."];
    await measured(siteId, "drift");
    offer.lines = lines;
    expect([await changesOf(siteId), await db.$count(rawResponse, eq(rawResponse.siteId, siteId))]).toEqual([[], 2]);
  });
  it("a page that does not open is no change", async () => {
    const siteId = await known("wzor.example");
    await measured(siteId, "drift");
    const offer = siteAt("wzor.example")!.pages["/oferta/stoly"];
    offer.status = 500;
    await measured(siteId, "drift");
    delete offer.status;
    await measured(siteId, "drift");
    expect(await changesOf(siteId)).toEqual([]);
  });
});
